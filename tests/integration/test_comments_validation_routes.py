"""Comment input validation + parent/post integrity (audit F-08, F-13)."""
import pytest
from extensions import db
from models import Comment, Post

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_create_comment_validation(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    for body, frag in [
        ({"post_id": post.id, "text_content": 5}, "must be a string"),
        ({"post_id": post.id, "text_content": None}, "required"),
        ({"post_id": post.id, "text_content": "x" * 5001}, "too long"),
        ({"post_id": "abc", "text_content": "hi"}, "Post ID is required"),
        ({"post_id": post.id, "parent_id": "x", "text_content": "hi"}, "Invalid parent"),
        ({"post_id": post.id, "text_content": "hi", "resources": [{"url": "javascript:alert(1)"}]}, "not allowed"),
    ]:
        r = client.post(f"{P}/comments/create", json=body, headers=H(u))
        assert r.status_code == 400, (body, r.get_json())
        assert frag in r.get_json()["message"], (body, r.get_json())
    assert Comment.query.count() == 0


def test_reply_parent_must_belong_to_same_post(client, make_user, make_post, make_comment, H):
    victim, attacker = make_user(), make_user()
    post_a = make_post(attacker, title="open post")
    post_b = make_post(victim, title="other post")
    cb = make_comment(post_b, victim)
    post_b.comments_count = 1
    db.session.commit()
    r = client.post(f"{P}/comments/create",
                    json={"post_id": post_a.id, "parent_id": cb.id, "text_content": "injected"}, headers=H(attacker))
    assert r.status_code == 400
    db.session.expire_all()
    assert Comment.query.filter_by(text_content="injected").count() == 0
    assert Post.query.get(post_a.id).comments_count == 0


def test_valid_reply_still_works(client, make_user, make_post, make_comment, H):
    u, v = make_user(), make_user()
    post = make_post(u)
    top = make_comment(post, u)
    db.session.commit()
    r = client.post(f"{P}/comments/create", json={"post_id": post.id, "parent_id": top.id, "text_content": "ok"}, headers=H(v))
    assert r.status_code == 201


def test_edit_comment_rules(client, make_user, make_post, make_comment, H):
    u = make_user()
    post = make_post(u)
    c = make_comment(post, u)
    gone = make_comment(post, u)
    gone.is_deleted = True
    db.session.commit()
    assert client.patch(f"{P}/comments/{c.id}", json={"text_content": "x" * 5001}, headers=H(u)).status_code == 400
    assert client.patch(f"{P}/comments/{c.id}", json={"text_content": 7}, headers=H(u)).status_code == 400
    r = client.patch(f"{P}/comments/{gone.id}", json={"text_content": "resurrect"}, headers=H(u))
    assert r.status_code == 400 and "deleted" in r.get_json()["message"]
    assert client.patch(f"{P}/comments/{c.id}", json={"text_content": "fine"}, headers=H(u)).status_code == 200


def test_edit_comment_replaces_attachments(client, make_user, make_post, make_comment, H):
    u = make_user()
    post = make_post(u)
    c = make_comment(post, u)
    db.session.commit()
    files = [{"url": "https://res.cloudinary.com/demo/raw/upload/v1/notes.pdf", "type": "document", "filename": "notes.pdf"}]
    r = client.patch(f"{P}/comments/{c.id}", json={"text_content": c.text_content, "resources": files}, headers=H(u))
    assert r.status_code == 200, r.get_json()  # attachments alone are a change
    assert r.get_json()["data"]["resources"] == files
    db.session.expire_all()
    assert Comment.query.get(c.id).resources == files
    # leaving `resources` out keeps them; an empty list removes them; a bad URL is refused
    assert client.patch(f"{P}/comments/{c.id}", json={"text_content": "reworded"}, headers=H(u)).status_code == 200
    db.session.expire_all()
    assert Comment.query.get(c.id).resources == files
    bad = client.patch(f"{P}/comments/{c.id}", json={"text_content": "x ok", "resources": [{"url": "javascript:alert(1)"}]}, headers=H(u))
    assert bad.status_code == 400
    assert client.patch(f"{P}/comments/{c.id}", json={"text_content": "reworded", "resources": []}, headers=H(u)).status_code == 200
    db.session.expire_all()
    assert Comment.query.get(c.id).resources == []
