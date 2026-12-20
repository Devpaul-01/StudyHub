"""
tests/integration/test_stream_token.py

The SPA runs on a different site (Vercel) from this API (Railway), so Socket.IO, SSE
streams and large uploads reach the API directly and cannot use the first-party session
cookie. They carry a short-lived, endpoint-scoped "stream token" minted from the
cookie-authenticated session. These tests pin the security properties of that design.
"""

import datetime

import jwt
import pytest

pytestmark = pytest.mark.integration


def _session_client(client, user):
    """Authenticate `client` the way the browser does: access_token cookie + matching csrf pair."""
    import secrets

    from routes.student.helpers import _build_access_token

    client.set_cookie("access_token", _build_access_token(user))
    token = secrets.token_urlsafe(16)
    client.set_cookie("csrf_token", token)
    return {"X-CSRF-Token": token}


def _mint(client, user):
    headers = _session_client(client, user)
    resp = client.post("/student/auth/stream-token", headers=headers)
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()["data"]


class TestMinting:
    def test_session_can_mint_a_five_minute_scoped_token(self, client, make_user, app):
        user = make_user(status="approved")
        data = _mint(client, user)
        assert data["expires_in"] == 300
        claims = jwt.decode(data["token"], app.config["SECRET_KEY"], algorithms=["HS256"])
        assert claims["user_id"] == user.id
        assert claims["scope"] == "stream"
        ttl = claims["exp"] - datetime.datetime.now(datetime.timezone.utc).timestamp()
        assert 280 < ttl <= 300

    def test_minting_requires_authentication(self, client):
        resp = client.post("/student/auth/stream-token")
        # CSRF runs first for unauthenticated cookie-less POSTs; either way it is refused.
        assert resp.status_code in (401, 403)

    def test_minting_requires_csrf(self, client, make_user):
        from routes.student.helpers import _build_access_token

        user = make_user(status="approved")
        client.set_cookie("access_token", _build_access_token(user))
        assert client.post("/student/auth/stream-token").status_code == 403

    def test_a_stream_token_cannot_mint_another(self, client, make_user):
        user = make_user(status="approved")
        token = _mint(client, user)["token"]
        fresh = client.application.test_client()
        resp = fresh.post("/student/auth/stream-token", headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code == 403
        assert resp.get_json()["code"] == "token_scope"


class TestScope:
    def test_stream_token_is_rejected_on_ordinary_endpoints(self, client, make_user):
        user = make_user(status="approved")
        token = _mint(client, user)["token"]
        fresh = client.application.test_client()
        resp = fresh.get("/student/users/me", headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code == 403
        assert resp.get_json()["code"] == "token_scope"

    def test_stream_token_is_accepted_on_an_allow_listed_endpoint_without_csrf(self, client, make_user):
        """The upload endpoint must get past CSRF and auth (it then fails validation: no file)."""
        user = make_user(status="approved")
        token = _mint(client, user)["token"]
        fresh = client.application.test_client()
        resp = fresh.post("/student/profile/avatar/upload", headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code not in (401, 403), resp.get_json()

    def test_expired_stream_token_is_a_401_not_a_csrf_bypass(self, client, make_user, app):
        user = make_user(status="approved")
        expired = jwt.encode(
            {"user_id": user.id, "scope": "stream", "exp": datetime.datetime.utcnow() - datetime.timedelta(seconds=5)},
            app.config["SECRET_KEY"], algorithm="HS256",
        )
        fresh = client.application.test_client()
        resp = fresh.post("/student/profile/avatar/upload", headers={"Authorization": f"Bearer {expired}"})
        assert resp.status_code == 403  # CSRF: an expired stream token earns no exemption

    def test_ordinary_bearer_token_still_needs_csrf(self, client, make_user, auth_headers):
        user = make_user(status="approved")
        resp = client.post("/student/profile/avatar/upload", headers=auth_headers(user))
        assert resp.status_code == 403
        assert "CSRF" in resp.get_json()["message"]


class TestAuthErrorCodes:
    def test_missing_expired_and_invalid_tokens_carry_machine_codes(self, client, make_user, app):
        user = make_user(status="approved")
        assert client.get("/student/users/me").get_json()["code"] == "auth_required"
        expired = jwt.encode(
            {"user_id": user.id, "exp": datetime.datetime.utcnow() - datetime.timedelta(seconds=5)},
            app.config["SECRET_KEY"], algorithm="HS256",
        )
        resp = client.get("/student/users/me", headers={"Authorization": f"Bearer {expired}"})
        assert (resp.status_code, resp.get_json()["code"]) == (401, "token_expired")
        resp = client.get("/student/users/me", headers={"Authorization": "Bearer garbage"})
        assert (resp.status_code, resp.get_json()["code"]) == (401, "invalid_token")


class TestCookies:
    def test_csrf_cookie_lives_as_long_as_the_refresh_token(self, client, make_user):
        from werkzeug.security import generate_password_hash

        make_user(username="cookieuser", pin=generate_password_hash("pw-12345"), status="approved", email_verified=True)
        resp = client.post("/student/login", json={"username_or_email": "cookieuser", "password": "pw-12345"})
        assert resp.status_code == 200, resp.get_json()
        cookies = {h.split("=", 1)[0]: h for h in resp.headers.getlist("Set-Cookie")}
        assert "Max-Age=604800" in cookies["csrf_token"]
        assert "Max-Age=604800" in cookies["refresh_token"]
        assert "Max-Age=1800" in cookies["access_token"]
        assert "HttpOnly" not in cookies["csrf_token"]
        assert "HttpOnly" in cookies["access_token"]


class TestSessionCheckRateLimit:
    def test_session_check_is_not_throttled_at_the_default_50_per_hour(self, client, make_user):
        user = make_user(status="approved")
        headers = _session_client(client, user)
        del headers
        codes = {client.get("/student/users/me").status_code for _ in range(55)}
        assert codes == {200}


class TestForwardedPrefix:
    def test_proxy_fix_honours_x_forwarded_prefix(self, app):
        """The Vercel rewrite serves this API under /api and sends X-Forwarded-Prefix, so external
        URLs (the Google OAuth redirect URI) must include it. Werkzeug's ProxyFix does the work
        when x_prefix is enabled."""
        from werkzeug.middleware.proxy_fix import ProxyFix

        layer = app.wsgi_app
        while not isinstance(layer, ProxyFix):  # Socket.IO wraps the WSGI app in its own middleware
            layer = getattr(layer, "wsgi_app", None) or layer.app
        assert layer.x_prefix == 1

        captured = {}

        def inner(environ, start_response):
            captured["script_name"] = environ.get("SCRIPT_NAME")
            captured["host"] = environ.get("HTTP_HOST")
            start_response("200 OK", [])
            return [b""]

        from werkzeug.test import EnvironBuilder

        proxied = ProxyFix(inner, x_for=0, x_proto=1, x_host=1, x_prefix=layer.x_prefix)
        env = EnvironBuilder(path="/google/callback", headers={
            "X-Forwarded-Prefix": "/api", "X-Forwarded-Host": "app.example.com", "X-Forwarded-Proto": "https",
        }).get_environ()
        proxied(env, lambda *a, **k: None)
        assert captured == {"script_name": "/api", "host": "app.example.com"}


class TestSocketHandshake:
    def test_socket_accepts_a_stream_token_in_the_auth_payload_without_a_cookie(self, app, ws_manager, make_user):
        from routes.student.helpers import build_stream_token

        user = make_user(status="approved")
        with app.app_context():
            token = build_stream_token(user)
        sio = ws_manager.socketio.test_client(app, flask_test_client=app.test_client(), auth={"token": token})
        try:
            assert sio.is_connected()
            events = [e["name"] for e in sio.get_received()]
            assert "authenticated" in events
        finally:
            sio.disconnect()

    def test_socket_without_any_token_is_refused(self, app, ws_manager):
        sio = ws_manager.socketio.test_client(app, flask_test_client=app.test_client())
        assert not sio.is_connected()

    def test_socket_with_a_garbage_token_is_refused(self, app, ws_manager):
        sio = ws_manager.socketio.test_client(app, flask_test_client=app.test_client(), auth={"token": "nope"})
        assert not sio.is_connected()


class TestSitePathsBehindPrefix:
    """Emailed links and Google failure redirects point at SPA pages, so they must not carry the
    /api mount prefix (the rewrite would send them back to the API, not the SPA)."""

    def _with_prefix(self, app, prefix):
        return app.test_request_context("/", environ_overrides={"SCRIPT_NAME": prefix})

    def test_site_path_strips_the_script_root(self, app):
        from routes.student.helpers import site_path

        with self._with_prefix(app, "/api"):
            assert site_path("student.student_auth.login") == "/student/login"

    def test_site_path_is_unchanged_without_a_prefix(self, app):
        from routes.student.helpers import site_path

        with app.test_request_context("/"):
            assert site_path("student.student_auth.login") == "/student/login"

    def test_public_url_has_no_api_segment(self, app):
        from routes.student.helpers import public_url

        app.config["PUBLIC_BASE_URL"] = "https://app.example.com"
        with self._with_prefix(app, "/api"):
            url = public_url("student.student_auth.verify_email_api", token="tok")
        assert url == "https://app.example.com/student/verify-email/tok"
