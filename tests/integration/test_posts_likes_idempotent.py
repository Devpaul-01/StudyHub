"""Likes: idempotent set/unset, race-safe toggle, atomic counter (audit F-09, F-11)."""
import pytest
from extensions import db
from models import Post, PostReaction

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_put_like_is_idempotent(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    r1 = client.put(f"{P}/posts/{post.id}/like", json={}, headers=H(b)).get_json()["data"]
    r2 = client.put(f"{P}/posts/{post.id}/like", json={}, headers=H(b)).get_json()["data"]
    assert (r1["liked"], r1["count"], r1["changed"]) == (True, 1, True)
    assert (r2["liked"], r2["count"], r2["changed"]) == (True, 1, False)
    assert PostReaction.query.filter_by(post_id=post.id).count() == 1


def test_delete_like_is_idempotent_and_never_negative(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    client.put(f"{P}/posts/{post.id}/like", json={}, headers=H(b))
    d1 = client.delete(f"{P}/posts/{post.id}/like", headers=H(b)).get_json()["data"]
    d2 = client.delete(f"{P}/posts/{post.id}/like", headers=H(b)).get_json()["data"]
    assert (d1["liked"], d1["count"], d1["changed"]) == (False, 0, True)
    assert (d2["liked"], d2["count"], d2["changed"]) == (False, 0, False)


def test_toggle_still_works_and_reports_liked_and_count(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    r = client.post(f"{P}/posts/{post.id}/react", json={}, headers=H(b))
    assert r.status_code == 201
    assert r.get_json()["data"] == {"liked": True, "count": 1}
    r = client.post(f"{P}/posts/{post.id}/react", json={}, headers=H(b))
    assert r.status_code == 200 and r.get_json()["data"] == {"liked": False, "count": 0}


def test_like_missing_post_404(client, make_user, H):
    u = make_user()
    db.session.commit()
    assert client.put(f"{P}/posts/999999/like", json={}, headers=H(u)).status_code == 404
    assert client.post(f"{P}/posts/999999/react", json={}, headers=H(u)).status_code == 404


def test_put_like_counter_is_relative_not_lost_when_row_changes_underneath(client, make_user, make_post, H):
    """Counter is a relative UPDATE: a concurrent change to the row is preserved."""
    a, b = make_user(), make_user()
    post = make_post(a, positive_reactions_count=5)
    db.session.commit()
    db.session.execute(Post.__table__.update().where(Post.id == post.id).values(positive_reactions_count=50))
    db.session.commit()
    client.put(f"{P}/posts/{post.id}/like", json={}, headers=H(b))
    db.session.expire_all()
    assert Post.query.get(post.id).positive_reactions_count == 51
