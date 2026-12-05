"""Comment delete/list lifecycle, counters, notifications, query budget (audit F-15, F-17)."""
import pytest
from sqlalchemy import event
from extensions import db
from models import Comment, Notification, Post

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def _post(client, H, user, pid, text="hello", parent=None):
    body = {"post_id": pid, "text_content": text}
    if parent:
        body["parent_id"] = parent
    r = client.post(f"{P}/comments/create", json=body, headers=H(user))
    assert r.status_code == 201, r.get_json()
    return r.get_json()["data"]["comment"]["id"]


def test_comment_counters_follow_create_and_delete(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    top = _post(client, H, b, post.id)
    reply = _post(client, H, a, post.id, parent=top)
    db.session.expire_all()
    assert Post.query.get(post.id).comments_count == 2
    assert Comment.query.get(top).replies_count == 1
    assert client.delete(f"{P}/comments/{reply}", headers=H(a)).status_code == 200
    db.session.expire_all()
    assert Post.query.get(post.id).comments_count == 1
    assert Comment.query.get(top).replies_count == 0


def test_delete_comment_is_idempotent(client, make_user, make_post, make_comment, H):
    u = make_user()
    post = make_post(u)
    c1, c2 = make_comment(post, u), make_comment(post, u)
    post.comments_count = 2
    db.session.commit()
    for _ in range(3):
        assert client.delete(f"{P}/comments/{c1.id}", headers=H(u)).status_code == 200
    db.session.expire_all()
    assert Post.query.get(post.id).comments_count == 1


def test_deleting_the_solution_reopens_the_question(client, make_user, make_post, make_comment, H):
    author, helper = make_user(), make_user()
    post = make_post(author, post_type="question")
    c = make_comment(post, helper)
    post.comments_count = 1
    db.session.commit()
    client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": c.id}, headers=H(author))
    client.delete(f"{P}/comments/{c.id}", headers=H(helper))
    db.session.expire_all()
    p, cc = Post.query.get(post.id), Comment.query.get(c.id)
    assert p.is_solved is False and p.solved_at is None
    assert cc.is_solution is False and cc.is_deleted is True and cc.resources == []


def test_deleted_parent_with_replies_stays_as_placeholder(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    top = _post(client, H, a, post.id, "secret parent")
    _post(client, H, b, post.id, "a reply", parent=top)
    client.delete(f"{P}/comments/{top}", headers=H(a))
    data = client.get(f"{P}/posts/{post.id}/comments", headers=H(b)).get_json()["data"]["comments"]
    assert len(data) == 1
    assert data[0]["is_deleted"] is True
    assert data[0]["text_content"] == "[deleted]"
    assert data[0]["author"]["name"] == "[deleted]" and data[0]["can_reply"] is False
    assert [r["text_content"] for r in data[0]["replies"]] == ["a reply"]


def test_deleted_leaf_comment_is_hidden(client, make_user, make_post, H):
    a = make_user()
    post = make_post(a)
    db.session.commit()
    top = _post(client, H, a, post.id)
    client.delete(f"{P}/comments/{top}", headers=H(a))
    assert client.get(f"{P}/posts/{post.id}/comments", headers=H(a)).get_json()["data"]["comments"] == []


def test_deleted_comment_resources_not_served(client, make_user, make_post, make_comment, H):
    u = make_user()
    post = make_post(u)
    c = make_comment(post, u)
    db.session.commit()
    client.delete(f"{P}/comments/{c.id}", headers=H(u))
    assert client.get(f"{P}/comments/{c.id}/resources", headers=H(u)).status_code == 404


def test_reply_notifies_parent_comment_author(client, make_user, make_post, H):
    post_author, commenter, replier = make_user(), make_user(), make_user()
    post = make_post(post_author)
    db.session.commit()
    top = _post(client, H, commenter, post.id)
    _post(client, H, replier, post.id, parent=top)
    assert Notification.query.filter(Notification.user_id == commenter.id,
                                     Notification.title.like("%replied to your comment")).count() == 1
    assert Notification.query.filter(Notification.user_id == post_author.id,
                                     Notification.title.like("%replied to your comment")).count() == 0


def test_listing_query_count_is_constant(client, make_user, make_post, make_comment, H):
    u = make_user()
    post = make_post(u)
    for _ in range(40):
        make_comment(post, make_user())
    db.session.commit()
    n = {"q": 0}

    def count(conn, cur, st, p, ctx, many):
        n["q"] += 1
    event.listen(db.engine, "before_cursor_execute", count)
    try:
        r = client.get(f"{P}/posts/{post.id}/comments", headers=H(u))
    finally:
        event.remove(db.engine, "before_cursor_execute", count)
    assert r.status_code == 200 and len(r.get_json()["data"]["comments"]) == 40
    assert n["q"] <= 15, n["q"]   # was ~3 queries per comment (94 for 30 comments)


def test_listing_pagination(client, make_user, make_post, make_comment, H):
    u = make_user()
    post = make_post(u)
    for _ in range(5):
        make_comment(post, u)
    db.session.commit()
    p1 = client.get(f"{P}/posts/{post.id}/comments?per_page=2&page=1", headers=H(u)).get_json()["data"]
    p2 = client.get(f"{P}/posts/{post.id}/comments?per_page=2&page=2", headers=H(u)).get_json()["data"]
    p3 = client.get(f"{P}/posts/{post.id}/comments?per_page=2&page=3", headers=H(u)).get_json()["data"]
    assert len(p1["comments"]) == 2 and p1["pagination"]["has_more"] is True and p1["pagination"]["total"] == 5
    assert len(p3["comments"]) == 1 and p3["pagination"]["has_more"] is False
    ids = {c["id"] for d in (p1, p2, p3) for c in d["comments"]}
    assert len(ids) == 5
