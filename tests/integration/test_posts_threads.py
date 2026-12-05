"""Enabling a thread on an existing post creates it (audit F-20); creation rules live in services.thread_service."""
import pytest
from extensions import db
from models import Post, Thread, ThreadMember

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_enabling_thread_via_edit_creates_it_with_the_creator_as_member(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    r = client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": True, "max_members": 8}, headers=H(u))
    assert r.status_code == 200, r.get_json()
    db.session.expire_all()
    p = Post.query.get(post.id)
    t = Thread.query.filter_by(post_id=post.id).one()
    assert p.thread_enabled is True and t.max_members == 8
    assert ThreadMember.query.filter_by(thread_id=t.id, student_id=u.id).count() == 1


def test_edit_enable_is_idempotent_and_existing_thread_keeps_flag_on(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    for _ in range(2):
        assert client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": True}, headers=H(u)).status_code == 200
    assert Thread.query.filter_by(post_id=post.id).count() == 1
    client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": False}, headers=H(u))
    db.session.expire_all()
    assert Post.query.get(post.id).thread_enabled is True
    assert Thread.query.filter_by(post_id=post.id).count() == 1


def test_edit_thread_enabled_must_be_boolean_and_invalid_settings_rejected(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    assert client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": "yes"}, headers=H(u)).status_code == 400
    assert client.patch(f"{P}/posts/{post.id}/edit", json={"thread_enabled": True, "max_members": -5}, headers=H(u)).status_code == 400
    db.session.expire_all()
    assert Thread.query.filter_by(post_id=post.id).count() == 0 and Post.query.get(post.id).thread_enabled is False
