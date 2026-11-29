"""
Following a post notifies about comments and accepted solutions (audit NOTIF-24).
PostFollow.notify_on_comment / notify_on_solution used to be stored and never read.
"""
import pytest

from extensions import db
from models import Notification, PostFollow

pytestmark = pytest.mark.integration


def _follow(user, post, **flags):
    db.session.add(PostFollow(post_id=post.id, student_id=user.id, **flags))
    db.session.flush()


def _types(user):
    return sorted(n.notification_type for n in Notification.query.filter_by(user_id=user.id).all())


@pytest.fixture
def scene(client, db_session, make_user, make_post, auth_headers, csrf_headers):
    class S:
        pass
    s = S()
    s.author, s.commenter, s.follower = (make_user(status="approved") for _ in range(3))
    s.post = make_post(s.author, post_type="question", title="Integrals help")
    s.client = client
    s.comment_as = lambda user, text="an answer": client.post(
        "/student/comments/create", json={"post_id": s.post.id, "text_content": text},
        headers={**auth_headers(user), **csrf_headers(client)},
    )
    s.headers = lambda user: {**auth_headers(user), **csrf_headers(client)}
    return s


def test_follower_is_notified_of_a_new_comment(scene):
    _follow(scene.follower, scene.post)
    assert scene.comment_as(scene.commenter).status_code == 201
    assert _types(scene.follower) == ["post_follow_comment"]
    assert _types(scene.author) == ["comment"]


def test_follower_who_turned_comment_alerts_off_is_not_notified(scene):
    _follow(scene.follower, scene.post, notify_on_comment=False)
    scene.comment_as(scene.commenter)
    assert _types(scene.follower) == []


def test_the_commenter_is_not_notified_of_their_own_comment(scene):
    _follow(scene.commenter, scene.post)
    scene.comment_as(scene.commenter)
    assert _types(scene.commenter) == []


def test_author_who_also_follows_is_notified_once(scene):
    _follow(scene.author, scene.post)
    scene.comment_as(scene.commenter)
    assert _types(scene.author) == ["comment"]


def test_non_followers_get_nothing(scene, make_user):
    stranger = make_user(status="approved")
    scene.comment_as(scene.commenter)
    assert _types(stranger) == []


def test_follower_is_notified_when_a_solution_is_accepted(scene, make_comment):
    _follow(scene.follower, scene.post)
    comment = make_comment(scene.post, scene.commenter)
    resp = scene.client.post(
        f"/student/posts/{scene.post.id}/mark-solution",
        json={"comment_id": comment.id}, headers=scene.headers(scene.author),
    )
    assert resp.status_code == 200
    assert _types(scene.follower) == ["post_follow_solution"]
    assert _types(scene.commenter) == ["solution_accepted"]


def test_solution_alerts_respect_the_follow_flag(scene, make_comment):
    _follow(scene.follower, scene.post, notify_on_solution=False)
    comment = make_comment(scene.post, scene.commenter)
    scene.client.post(
        f"/student/posts/{scene.post.id}/mark-solution",
        json={"comment_id": comment.id}, headers=scene.headers(scene.author),
    )
    assert _types(scene.follower) == []


def test_blocked_commenter_does_not_reach_a_follower(scene, make_connection):
    make_connection(scene.follower, scene.commenter, status="blocked", blocked_by_id=scene.follower.id)
    _follow(scene.follower, scene.post)
    scene.comment_as(scene.commenter)
    assert _types(scene.follower) == []


def test_fan_out_is_bounded(scene, make_user, monkeypatch):
    from services import notification_service
    monkeypatch.setattr(notification_service, "POST_FOLLOWER_NOTIFY_LIMIT", 3)
    followers = [make_user(status="approved") for _ in range(6)]
    for f in followers:
        _follow(f, scene.post)
    scene.comment_as(scene.commenter)
    assert sum(1 for f in followers if _types(f)) == 3
