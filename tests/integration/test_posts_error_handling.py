"""Unexpected failures surface as 5xx and are logged; missing post is a clean 404 (audit F-12)."""
import logging
import pytest
from extensions import db

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_comments_of_missing_post_is_404_not_crash(client, make_user, H):
    u = make_user()
    db.session.commit()
    r = client.get(f"{P}/posts/999999/comments", headers=H(u))
    assert r.status_code == 404
    assert r.get_json()["message"] == "Post not found"


def test_feed_failure_is_500_and_logged(app, client, make_user, make_post, H, monkeypatch, caplog):
    u = make_user()
    make_post(u)
    db.session.commit()
    import routes.student.posts.crud as crud

    def boom(*a, **k):
        raise RuntimeError("db exploded")
    monkeypatch.setattr(crud, "hydrate_post_cards", boom)
    app.logger.propagate = True  # the app logger doesn't propagate to root by default
    with caplog.at_level(logging.ERROR):
        r = client.get(f"{P}/posts/feed", headers=H(u))
    assert r.status_code == 500
    assert any("Get feed error" in rec.getMessage() for rec in caplog.records)


def test_create_post_unexpected_error_is_500(client, make_user, H, monkeypatch):
    u = make_user()
    db.session.commit()
    import routes.student.posts.crud as crud
    monkeypatch.setattr(crud, "update_user_activity", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("x")))
    r = client.post(f"{P}/posts/create", json={"title": "A valid title", "text_content": "b"}, headers=H(u))
    assert r.status_code == 500
    assert r.get_json()["message"] == "Failed to create post"
