"""
Learnora error responses and id validation (LRN-16).

Before: ids outside the INTEGER range and unexpected exceptions both came
back as HTTP 500 with the raw exception text in the body.
"""

import pytest

from tests.integration.test_learnora_chat_route import (  # noqa: F401  (fixture re-exported)
    _conversation,
    fake_provider_and_assistant,
)

pytestmark = pytest.mark.integration

HUGE = 10**30
SECRET = "SELECT secret_column FROM internal_table host=db.internal.example"


def _chat(client, headers, **form):
    return client.post(
        "/student/learnora/api/chat",
        data=form,
        headers=headers,
        content_type="multipart/form-data",
    )


class TestIdValidation:
    @pytest.mark.parametrize("bad_id", [str(HUGE), "0", "-5", "2147483648", "1e3", "abc", " "])
    def test_chat_rejects_bad_conversation_ids_with_400(
        self, client, make_user, auth_headers, csrf_headers, bad_id
    ):
        user = make_user()
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _chat(client, headers, conversation_id=bad_id, message="hi")

        assert resp.status_code == 400
        assert "too large" not in resp.get_data(as_text=True).lower()

    def test_url_routes_return_404_for_out_of_range_ids(
        self, client, make_user, auth_headers, csrf_headers
    ):
        user = make_user()
        headers = {**auth_headers(user), **csrf_headers(client)}

        responses = [
            client.get(f"/student/learnora/api/conversations/{HUGE}", headers=headers),
            client.delete(f"/student/learnora/api/conversation/{HUGE}", headers=headers),
            client.post(f"/student/learnora/api/conversation/{HUGE}/clear", headers=headers),
            client.put(
                f"/student/learnora/api/conversation/{HUGE}/title",
                json={"title": "x"}, headers=headers,
            ),
        ]

        for resp in responses:
            assert resp.status_code == 404
            assert "too large" not in resp.get_data(as_text=True).lower()

    def test_reset_title_rejects_out_of_range_id(
        self, client, make_user, auth_headers, csrf_headers
    ):
        user = make_user()
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = client.post(
            "/student/learnora/api/chat/reset-title",
            json={"conversation_id": HUGE}, headers=headers,
        )

        assert resp.status_code == 400

    @pytest.mark.parametrize("bad_post_id", ["abc", "1; DROP TABLE posts", str(HUGE), "-1"])
    def test_chat_rejects_non_integer_post_id(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, bad_post_id,
    ):
        user = make_user()
        conv = _conversation(db_session, user)
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _chat(client, headers, conversation_id=str(conv.id), message="hi", post_id=bad_post_id)

        assert resp.status_code == 400
        assert "post_id" in resp.get_json()["message"]


class TestNoExceptionTextInResponses:
    def test_chat_unexpected_error_returns_generic_body(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, monkeypatch,
    ):
        import routes.student.learnora as learnora_module

        def boom(*a, **kw):
            raise RuntimeError(SECRET)

        monkeypatch.setattr(learnora_module, "_read_quota", boom)
        user = make_user()
        conv = _conversation(db_session, user)
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _chat(client, headers, conversation_id=str(conv.id), message="hi")

        assert resp.status_code == 500
        body = resp.get_json()
        assert body["code"] == "internal_error"
        assert "secret_column" not in resp.get_data(as_text=True)
        assert "internal.example" not in resp.get_data(as_text=True)

    def test_list_unexpected_error_returns_generic_body(
        self, client, make_user, auth_headers, monkeypatch
    ):
        import routes.student.learnora as learnora_module

        class _Exploding:
            @property
            def query(self):
                raise RuntimeError(SECRET)

            def __getattr__(self, name):
                raise RuntimeError(SECRET)

        monkeypatch.setattr(learnora_module, "AIConversation", _Exploding())
        user = make_user()

        resp = client.get("/student/learnora/api/conversation/list", headers=auth_headers(user))

        assert resp.status_code == 500
        assert resp.get_json()["code"] == "internal_error"
        assert "secret_column" not in resp.get_data(as_text=True)
