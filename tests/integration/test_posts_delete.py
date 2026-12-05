"""Post deletion: no FK failures, threads survive, counters/notifications/files cleaned (audit F-02, F-03, F-21)."""
from contextlib import contextmanager

import pytest
from extensions import db
from models import (AIConversation, Bookmark, BookmarkFolder, Comment, CommentHelpfulMark,
                    Notification, Post, PostReport, Thread, ThreadMessage, User)

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


@contextmanager
def fk_enforced():
    """FK enforcement ON. SQLite needs the pragma; Postgres always enforces."""
    db.session.commit()
    sqlite = db.engine.dialect.name == "sqlite"
    if sqlite:
        with db.engine.connect() as c:
            c.exec_driver_sql("PRAGMA foreign_keys=ON")
    try:
        yield
    finally:
        db.session.rollback()
        if sqlite:
            with db.engine.connect() as c:
                c.exec_driver_sql("PRAGMA foreign_keys=OFF")


@pytest.fixture
def captured_assets(monkeypatch):
    calls = []
    import routes.student.posts.crud as crud
    monkeypatch.setattr(crud, "enqueue_asset_cleanup", lambda assets: calls.append(assets))
    return calls


def test_delete_post_with_helpful_marked_comment_succeeds(client, make_user, make_post, make_comment, H, captured_assets):
    a, m = make_user(), make_user()
    post = make_post(a)
    c = make_comment(post, a)
    db.session.add(CommentHelpfulMark(comment_id=c.id, user_id=m.id))
    db.session.commit()
    with fk_enforced():
        assert client.delete(f"{P}/posts/{post.id}", headers=H(a)).status_code == 200
        db.session.expire_all()
        assert CommentHelpfulMark.query.count() == 0 and Comment.query.count() == 0


def test_delete_post_with_report_keeps_the_report_detached(client, make_user, make_post, H, captured_assets):
    a, rep = make_user(), make_user()
    post = make_post(a)
    db.session.add(PostReport(post_id=post.id, reported_by=rep.id, reason="spam"))
    db.session.commit()
    with fk_enforced():
        assert client.delete(f"{P}/posts/{post.id}", headers=H(a)).status_code == 200
        db.session.expire_all()
        assert Post.query.get(post.id) is None
        assert PostReport.query.count() == 1 and PostReport.query.first().post_id is None


def test_delete_post_referenced_by_ai_conversation_succeeds(client, make_user, make_post, make_comment, H, captured_assets):
    a, other = make_user(), make_user()
    post = make_post(a)
    c = make_comment(post, a)
    db.session.add(AIConversation(user_id=other.id, related_post_id=post.id, related_comment_id=c.id))
    db.session.commit()
    with fk_enforced():
        assert client.delete(f"{P}/posts/{post.id}", headers=H(a)).status_code == 200
        db.session.expire_all()
        conv = AIConversation.query.filter_by(user_id=other.id).first()
        assert conv.related_post_id is None and conv.related_comment_id is None


def test_delete_post_keeps_the_discussion_thread_and_messages(client, make_user, make_thread_member, H, captured_assets):
    a, other = make_user(), make_user()
    db.session.commit()
    r = client.post(f"{P}/posts/create", json={"title": "A valid title", "text_content": "x", "thread_enabled": True}, headers=H(a))
    pid = r.get_json()["data"]["post"]["id"]
    t = Thread.query.filter_by(post_id=pid).first()
    tid = t.id
    make_thread_member(t, other)
    db.session.add(ThreadMessage(thread_id=tid, sender_id=other.id, text_content="months of study chat"))
    db.session.commit()
    with fk_enforced():
        assert client.delete(f"{P}/posts/{pid}", headers=H(a)).status_code == 200
        db.session.expire_all()
        t = Thread.query.get(tid)
        assert t is not None and t.post_id is None
        assert ThreadMessage.query.filter_by(thread_id=tid).count() == 1


def test_delete_post_fixes_folder_counts_notifications_and_total_posts(client, make_user, make_post, H, captured_assets):
    a, b = make_user(), make_user()
    pid = client.post(f"{P}/posts/create", json={"title": "A valid title", "text_content": "x"}, headers=H(a)).get_json()["data"]["post"]["id"]
    client.post(f"{P}/comments/create", json={"post_id": pid, "text_content": "nice"}, headers=H(b))
    folder = BookmarkFolder(user_id=b.id, name="Saved", bookmark_count=1)
    db.session.add(folder)
    db.session.flush()
    db.session.add(Bookmark(post_id=pid, student_id=b.id, folder_id=folder.id))
    db.session.commit()
    db.session.expire_all()
    assert User.query.get(a.id).total_posts == 1
    assert Notification.query.filter_by(user_id=a.id, related_type="post", related_id=pid).count() == 1

    assert client.delete(f"{P}/posts/{pid}", headers=H(a)).status_code == 200
    db.session.expire_all()
    assert BookmarkFolder.query.get(folder.id).bookmark_count == 0
    assert Notification.query.filter_by(user_id=a.id, related_type="post", related_id=pid).count() == 0
    assert User.query.get(a.id).total_posts == 0


def test_delete_post_schedules_cloudinary_cleanup_after_commit(client, make_user, make_post, make_comment, H, captured_assets):
    a = make_user()
    post = make_post(a, resources=[
        {"url": "https://res.cloudinary.com/demo/image/upload/v123/study/pic.png", "type": "image", "filename": "pic.png"},
        {"url": "https://res.cloudinary.com/demo/raw/upload/v9/docs/notes.pdf", "type": "document", "filename": "notes.pdf"},
        {"url": "/static/uploads/local.png", "type": "image", "filename": "local.png"},
    ])
    make_comment(post, a, resources=[
        {"url": "https://res.cloudinary.com/demo/video/upload/v5/clips/a.mp4", "type": "video", "filename": "a.mp4"}])
    db.session.commit()
    assert client.delete(f"{P}/posts/{post.id}", headers=H(a)).status_code == 200
    (assets,) = captured_assets
    assert {(x["public_id"], x["resource_type"]) for x in assets} == {
        ("study/pic", "image"), ("docs/notes.pdf", "raw"), ("clips/a", "video")}


def test_delete_post_only_by_owner_and_missing(client, make_user, make_post, H, captured_assets):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    assert client.delete(f"{P}/posts/{post.id}", headers=H(b)).status_code == 403
    assert client.delete(f"{P}/posts/999999", headers=H(a)).status_code == 404
    assert Post.query.get(post.id) is not None
