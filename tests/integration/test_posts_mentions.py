"""Mentions: notify once, cap fan-out, sync on edit (audit F-14)."""
import pytest
from extensions import db
from models import Mention, Notification

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def _mention_notifs(user):
    return Notification.query.filter_by(user_id=user.id, notification_type="mention").count()


def _create(client, H, author, text):
    r = client.post(f"{P}/posts/create", json={"title": "A valid title", "text_content": text}, headers=H(author))
    assert r.status_code == 201
    return r.get_json()["data"]["post"]["id"]


def test_editing_a_post_does_not_renotify_existing_mentions(client, make_user, H):
    author, bob = make_user(), make_user(username="bobby")
    db.session.commit()
    pid = _create(client, H, author, "hi @bobby")
    for text in ("hi @bobby (typo fixed)", "hi @bobby (typo fixed again)"):
        client.patch(f"{P}/posts/{pid}/edit", json={"text_content": text}, headers=H(author))
    assert _mention_notifs(bob) == 1
    assert Mention.query.filter_by(mentioned_in_id=pid, mentioned_in_type="post").count() == 1


def test_edit_notifies_only_newly_mentioned_and_drops_removed(client, make_user, H):
    author = make_user()
    bob, carol = make_user(username="bobby"), make_user(username="carol")
    db.session.commit()
    pid = _create(client, H, author, "hi @bobby")
    client.patch(f"{P}/posts/{pid}/edit", json={"text_content": "hi @carol"}, headers=H(author))
    assert _mention_notifs(bob) == 1 and _mention_notifs(carol) == 1
    rows = Mention.query.filter_by(mentioned_in_id=pid, mentioned_in_type="post").all()
    assert [r.mentioned_user_id for r in rows] == [carol.id]


def test_repeated_name_and_self_mentions_count_once(client, make_user, H):
    author, bob = make_user(username="writer1"), make_user(username="bobby")
    db.session.commit()
    _create(client, H, author, "@bobby @bobby @BOBBY @writer1")
    assert _mention_notifs(bob) == 1
    assert _mention_notifs(author) == 0


def test_mentions_are_capped(client, make_user, H):
    from services.post_validation import MAX_MENTIONS
    author = make_user()
    users = [make_user(username=f"person{i:02d}") for i in range(MAX_MENTIONS + 5)]
    db.session.commit()
    _create(client, H, author, " ".join(f"@person{i:02d}" for i in range(MAX_MENTIONS + 5)))
    assert sum(_mention_notifs(u) for u in users) == MAX_MENTIONS


def test_comment_edit_follows_same_rules(client, make_user, make_post, H):
    author, bob = make_user(), make_user(username="bobby")
    post = make_post(author)
    db.session.commit()
    cid = client.post(f"{P}/comments/create", json={"post_id": post.id, "text_content": "yo @bobby"},
                      headers=H(author)).get_json()["data"]["comment"]["id"]
    client.patch(f"{P}/comments/{cid}", json={"text_content": "yo @bobby fixed"}, headers=H(author))
    assert _mention_notifs(bob) == 1


def test_unknown_username_is_ignored(client, make_user, H):
    author = make_user()
    db.session.commit()
    assert _create(client, H, author, "hello @nobody_here")
