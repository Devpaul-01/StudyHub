"""Thread attached to a post: same rules as standalone threads (audit F-07, F-20)."""
import pytest
from extensions import db
from models import Post, Thread, ThreadMember

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def _create(client, H, user, **extra):
    return client.post(f"{P}/posts/create", json={"title": "A valid title", "text_content": "x", **extra}, headers=H(user))


def test_creator_is_member_and_counts_consistent(client, make_user, H):
    u = make_user()
    db.session.commit()
    r = _create(client, H, u, thread_enabled=True, max_members=5)
    pid = r.get_json()["data"]["post"]["id"]
    t = Thread.query.filter_by(post_id=pid).one()
    members = ThreadMember.query.filter_by(thread_id=t.id).all()
    assert [(m.student_id, m.role) for m in members] == [(u.id, "creator")]
    assert t.member_count == 1 and t.max_members == 5


def test_author_is_thread_member_in_feed(client, make_user, H):
    u = make_user()
    db.session.commit()
    _create(client, H, u, thread_enabled=True)
    post = client.get(f"{P}/posts/feed", headers=H(u)).get_json()["data"]["posts"][0]
    assert post["user_interactions"]["is_thread_member"] is True


def test_reconciliation_finds_no_thread_drift(client, make_user, H):
    from services.reconciliation_service import reconcile_denormalized_counts
    u = make_user()
    db.session.commit()
    _create(client, H, u, thread_enabled=True)
    rep = reconcile_denormalized_counts()
    assert not [d for d in rep.drifts_found if d.model == "Thread"]


def test_invalid_thread_settings_rejected(client, make_user, H):
    u = make_user()
    db.session.commit()
    for extra in ({"max_members": -5}, {"max_members": 1}, {"max_members": 51}, {"max_members": "9"}):
        assert _create(client, H, u, thread_enabled=True, **extra).status_code == 400
    assert Post.query.count() == 0 and Thread.query.count() == 0


def test_enabling_thread_via_edit_creates_it(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    r = client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": True, "max_members": 8}, headers=H(u))
    assert r.status_code == 200
    db.session.expire_all()
    p = Post.query.get(post.id)
    t = Thread.query.filter_by(post_id=post.id).one()
    assert p.thread_enabled is True and t.max_members == 8
    assert ThreadMember.query.filter_by(thread_id=t.id, student_id=u.id, role="creator").count() == 1


def test_edit_enable_is_idempotent_and_disable_blocked_when_thread_exists(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    for _ in range(2):
        assert client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": True}, headers=H(u)).status_code == 200
    assert Thread.query.filter_by(post_id=post.id).count() == 1
    client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": False}, headers=H(u))
    db.session.expire_all()
    assert Post.query.get(post.id).thread_enabled is True  # an existing thread keeps the flag on
    assert Thread.query.filter_by(post_id=post.id).count() == 1


def test_edit_thread_enabled_must_be_boolean(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    assert client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": "yes"}, headers=H(u)).status_code == 400
