"""Input validation on post create/edit (audit F-13)."""
import pytest
from extensions import db
from models import Post

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


GOOD = {"title": "A valid title", "text_content": "body"}


def test_create_rejects_non_string_fields_with_400_message(client, make_user, H):
    u = make_user()
    db.session.commit()
    for body, frag in [
        ({"title": 12345}, "Title must be a string"),
        ({**GOOD, "text_content": 5}, "Content must be a string"),
        ({**GOOD, "text_content": "x" * 20001}, "too long"),
        ({**GOOD, "post_type": ["question"]}, "Invalid post type"),
        ({**GOOD, "department": "x" * 101}, "Department too long"),
        ({**GOOD, "resources": "nope"}, "Resources must be a list"),
        ({**GOOD, "resources": [{"url": "javascript:alert(1)"}]}, "not allowed"),
        ({**GOOD, "resources": [{"url": "https://evil.example/a.png"}]}, "not allowed"),
        ({**GOOD, "thread_enabled": "yes"}, "thread_enabled must be a boolean"),
        ({**GOOD, "thread_enabled": True, "max_members": -5}, "Max members"),   # message from services.thread_service
        ({**GOOD, "thread_enabled": True, "thread_title": "x" * 201}, ""),       # rejected by services.thread_service
    ]:
        r = client.post(f"{P}/posts/create", json=body, headers=H(u))
        assert r.status_code == 400, (body, r.get_json())
        assert frag in r.get_json()["message"], (body, r.get_json())
    assert Post.query.count() == 0


def test_create_rejects_non_object_body(client, make_user, H):
    u = make_user()
    db.session.commit()
    r = client.post(f"{P}/posts/create", data=b"[1,2]", headers={**H(u), "Content-Type": "application/json"})
    assert r.status_code == 400
    assert "JSON object" in r.get_json()["message"]


def test_create_normalises_tags_and_accepts_cloudinary_resources(client, make_user, H):
    u = make_user()
    db.session.commit()
    body = {**GOOD, "tags": ["Python", " python ", 123, None, "ML"],
            "resources": [{"url": "https://res.cloudinary.com/demo/image/upload/a.png", "type": "image", "filename": "a.png"}]}
    r = client.post(f"{P}/posts/create", json=body, headers=H(u))
    assert r.status_code == 201
    post = Post.query.get(r.get_json()["data"]["post"]["id"])
    assert post.tags == ["python", "ml"]
    assert post.resources[0]["url"].startswith("https://res.cloudinary.com/")


def test_thread_enabled_with_blank_max_members_uses_default(client, make_user, H):
    u = make_user()
    db.session.commit()
    r = client.post(f"{P}/posts/create", json={**GOOD, "thread_enabled": True, "max_members": None}, headers=H(u))
    assert r.status_code == 201


def test_edit_validation(client, make_user, make_post, H):
    u = make_user()
    post = make_post(u)
    db.session.commit()
    for body, frag in [
        ({"title": "x" * 300}, "too long"),
        ({"title": 5}, "Title must be a string"),
        ({"title": "abc"}, "too short"),
        ({"text_content": ["a"]}, "Content must be a string"),
    ]:
        r = client.patch(f"{P}/posts/{post.id}/edit", json=body, headers=H(u))
        assert r.status_code == 400, body
        assert frag in r.get_json()["message"]
    r = client.patch(f"{P}/posts/{post.id}/edit", data=b"null", headers={**H(u), "Content-Type": "application/json"})
    assert r.status_code == 400 and "JSON object" in r.get_json()["message"]
    r = client.patch(f"{P}/posts/{post.id}/edit", json={"tags": ["A", 7, "b"]}, headers=H(u))
    assert r.status_code == 200
    db.session.expire_all()
    assert Post.query.get(post.id).tags == ["a", "b"]
