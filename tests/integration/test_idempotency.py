"""Create endpoints are safe to retry (audit F-25)."""
import fakeredis
import pytest
from extensions import db
from models import Comment, Post

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


@pytest.fixture
def fake_redis(monkeypatch):
    import routes.student.idempotency as idem
    r = fakeredis.FakeRedis()
    monkeypatch.setattr(idem, "redis_client", r)
    return r


BODY = {"title": "A valid title", "text_content": "same body"}


def test_identical_retry_returns_the_first_response_and_creates_one_post(client, make_user, H, fake_redis):
    u = make_user()
    db.session.commit()
    r1 = client.post(f"{P}/posts/create", json=BODY, headers=H(u))
    r2 = client.post(f"{P}/posts/create", json=BODY, headers=H(u))
    assert r1.status_code == r2.status_code == 201
    assert r2.headers.get("Idempotent-Replay") == "true" and "Idempotent-Replay" not in r1.headers
    assert r1.get_json()["data"]["post"]["id"] == r2.get_json()["data"]["post"]["id"]
    assert Post.query.filter_by(student_id=u.id).count() == 1


def test_explicit_key_dedupes_even_if_body_differs_and_is_per_user(client, make_user, H, fake_redis):
    a, b = make_user(), make_user()
    db.session.commit()
    h = lambda u: {**H(u), "Idempotency-Key": "abc-123"}
    client.post(f"{P}/posts/create", json=BODY, headers=h(a))
    r2 = client.post(f"{P}/posts/create", json={**BODY, "title": "Another title!"}, headers=h(a))
    r3 = client.post(f"{P}/posts/create", json=BODY, headers=h(b))      # same key, different user
    assert r2.headers.get("Idempotent-Replay") == "true"
    assert "Idempotent-Replay" not in r3.headers and r3.status_code == 201
    assert Post.query.count() == 2


def test_different_content_is_not_deduped(client, make_user, H, fake_redis):
    u = make_user()
    db.session.commit()
    client.post(f"{P}/posts/create", json=BODY, headers=H(u))
    r = client.post(f"{P}/posts/create", json={**BODY, "text_content": "different"}, headers=H(u))
    assert r.status_code == 201 and Post.query.count() == 2


def test_failed_request_releases_the_key_so_retry_works(client, make_user, H, fake_redis):
    u = make_user()
    db.session.commit()
    bad = {"title": "x", "text_content": "y"}      # fails validation (400)
    assert client.post(f"{P}/posts/create", json=bad, headers=H(u)).status_code == 400
    assert client.post(f"{P}/posts/create", json=bad, headers=H(u)).status_code == 400   # runs again, not a replay
    assert list(fake_redis.keys("idem:*")) == []


def test_in_flight_duplicate_gets_409(client, make_user, H, fake_redis):
    import json
    from routes.student.idempotency import _PENDING
    u = make_user()
    db.session.commit()
    body = json.dumps(BODY)
    hdrs = {**H(u), "Content-Type": "application/json"}
    assert client.post(f"{P}/posts/create", data=body, headers=hdrs).status_code == 201
    fake_redis.set(fake_redis.keys("idem:*")[0], _PENDING)   # simulate another worker still processing
    assert client.post(f"{P}/posts/create", data=body, headers=hdrs).status_code == 409


def test_comment_create_is_idempotent(client, make_user, make_post, H, fake_redis):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    body = {"post_id": post.id, "text_content": "double click"}
    r1 = client.post(f"{P}/comments/create", json=body, headers=H(b))
    r2 = client.post(f"{P}/comments/create", json=body, headers=H(b))
    assert r1.status_code == r2.status_code == 201
    assert Comment.query.filter_by(post_id=post.id).count() == 1
    db.session.expire_all()
    assert Post.query.get(post.id).comments_count == 1


def test_fails_open_when_redis_is_down(client, make_user, H, monkeypatch):
    import routes.student.idempotency as idem

    class Down:
        def set(self, *a, **k):
            raise ConnectionError("redis down")
    monkeypatch.setattr(idem, "redis_client", Down())
    u = make_user()
    db.session.commit()
    assert client.post(f"{P}/posts/create", json=BODY, headers=H(u)).status_code == 201


def test_no_redis_client_means_no_protection_and_no_error(client, make_user, H, monkeypatch):
    import routes.student.idempotency as idem
    monkeypatch.setattr(idem, "redis_client", None)
    u = make_user()
    db.session.commit()
    assert client.post(f"{P}/posts/create", json=BODY, headers=H(u)).status_code == 201


def test_overlong_key_rejected(client, make_user, H, fake_redis):
    u = make_user()
    db.session.commit()
    r = client.post(f"{P}/posts/create", json=BODY, headers={**H(u), "Idempotency-Key": "k" * 129})
    assert r.status_code == 400
