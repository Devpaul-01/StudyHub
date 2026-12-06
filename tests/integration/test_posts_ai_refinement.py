"""apply-refinement follows the same rules as editing a post (audit F-22)."""
import pytest
from extensions import db
from models import Post

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_blank_or_invalid_refinement_is_rejected_and_post_unchanged(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u, title="Original title", text_content="orig")
    db.session.commit()
    for body in ({"title": " ", "content": "x"}, {"title": "abc", "content": "x"},
                 {"title": "x" * 201, "content": "x"}, {"title": 5, "content": "x"},
                 {"title": "A good title", "content": 7}, {"title": "A good title", "content": "x" * 20001}):
        r = client.patch(f"{P}/posts/{post.id}/apply-refinement", json=body, headers=H(u))
        assert r.status_code == 400, body
    r = client.patch(f"{P}/posts/{post.id}/apply-refinement", data=b"[1]",
                     headers={**H(u), "Content-Type": "application/json"})
    assert r.status_code == 400
    db.session.expire_all()
    assert Post.query.get(post.id).title == "Original title"


def test_valid_refinement_applies(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    r = client.patch(f"{P}/posts/{post.id}/apply-refinement",
                     json={"title": "A much better title", "content": "Clearer text"}, headers=H(u))
    assert r.status_code == 200
    db.session.expire_all()
    p = Post.query.get(post.id)
    assert p.title == "A much better title" and p.text_content == "Clearer text" and p.edited_at is not None


def test_only_author_can_apply(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    r = client.patch(f"{P}/posts/{post.id}/apply-refinement", json={"title": "A good title", "content": "x"}, headers=H(b))
    assert r.status_code == 403


def test_ask_learnora_is_post_only(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    assert client.get(f"{P}/posts/{post.id}/ask-learnora", headers=H(u)).status_code == 405
