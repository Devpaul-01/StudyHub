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


class TestRefineDraft:
    """POST /posts/refine-draft refines text that is not saved yet (the composer)."""

    def test_rejects_missing_or_oversized_input_and_needs_login(self, client, make_user, H):
        u = make_user()
        assert client.post(f"{P}/posts/refine-draft", json={"title": "Fine title", "text_content": "x"}).status_code in (401, 403)
        for body in ({}, {"title": "Fine title"}, {"text_content": "body only"}, {"title": " ", "text_content": "x"},
                     {"title": "Fine title", "text_content": "x" * 20001}, {"title": "Fine title", "text_content": 4}):
            assert client.post(f"{P}/posts/refine-draft", json=body, headers=H(u)).status_code == 400, body
        assert client.post(f"{P}/posts/refine-draft", data=b"[1]", headers={**H(u), "Content-Type": "application/json"}).status_code == 400

    def test_streams_the_refined_pair_without_saving_anything(self, client, make_user, H, monkeypatch):
        import json
        from services import ai_provider_service as svc

        seen = {}

        class FakeAssistant:
            def __init__(self, provider): pass
            def select_model(self, has_images=False): pass
            def stream_response(self, messages, has_images=False):
                seen["prompt"] = messages[-1]["content"]
                yield 'data: {"content": "{\\"title\\": \\"Sharper title\\", "}\n\n'
                yield 'data: {"content": "\\"content\\": \\"Cleaner body\\"}"}\n\n'

        monkeypatch.setattr(svc.provider_manager, "get_working_provider", lambda needs_vision=False: object())
        monkeypatch.setattr(svc, "StudyAssistant", FakeAssistant)
        u = make_user()
        before = Post.query.count()
        r = client.post(f"{P}/posts/refine-draft", json={"title": "Rough title", "text_content": "rough body", "instructions": "shorter"}, headers=H(u))
        assert r.status_code == 200 and r.mimetype == "text/event-stream"
        events = [json.loads(line[6:]) for line in r.get_data(as_text=True).split("\n\n") if line.startswith("data: ")]
        assert events[-1] == {"type": "done", "success": True, "refined": {"title": "Sharper title", "content": "Cleaner body"}}
        assert "Rough title" in seen["prompt"] and "rough body" in seen["prompt"] and "shorter" in seen["prompt"]
        assert Post.query.count() == before
