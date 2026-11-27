"""
Notifications link to pages that exist (audit NOTIF-10). Almost every producer
passed no link, and the two that did pointed at /help-request/<id> and
/student/badges/, neither of which is a route.
"""
from unittest.mock import patch

import pytest

from models import Notification
from services import notification_service, notification_types


def _create(user_id, ntype, related_type=None, related_id=None, **kw):
    with patch("services.websocket_messages.message_ws_manager"):
        notification_service.notify(user_id, "t", "b", ntype, related_type=related_type, related_id=related_id, **kw)
    return Notification.query.filter_by(user_id=user_id).order_by(Notification.id.desc()).first()


def test_post_and_comment_link_to_the_post(db_session, make_user, make_post, make_comment):
    user = make_user()
    post = make_post(make_user())
    comment = make_comment(post, make_user())
    assert _create(user.id, "comment", "post", post.id).link == f"/student/posts/view/{post.id}"
    assert _create(user.id, "like", "comment", comment.id).link == f"/student/posts/view/{post.id}"


def test_thread_notifications_link_to_the_thread(db_session, make_user, make_thread):
    user = make_user()
    thread = make_thread(make_user())
    assert _create(user.id, "thread_invite", "thread", thread.id).link == f"/student/threads/view/{thread.id}"
    assert _create(user.id, "thread_mention", "thread", thread.id).link == f"/student/threads/view/{thread.id}"


@pytest.mark.parametrize("ntype", ["thread_deleted", "thread_removed"])
def test_threads_the_recipient_cannot_open_have_no_link(db_session, make_user, make_thread, ntype):
    user = make_user()
    thread = make_thread(make_user())
    assert _create(user.id, ntype, "thread", thread.id).link is None


def test_user_notifications_open_that_profile(db_session, make_user):
    me, other = make_user(), make_user(username="other_person")
    assert _create(me.id, "connection_request", "user", other.id).link == "/student/profile/view/other_person"


def test_badge_notification_opens_the_recipients_own_profile(db_session, make_user):
    me = make_user(username="badge_winner")
    assert _create(me.id, "badge_earned", "badge", 1).link == "/student/profile/view/badge_winner"


@pytest.mark.parametrize("ntype", sorted(notification_types.APP_HOME_TYPES))
def test_homework_notifications_open_the_app_home(db_session, make_user, ntype):
    me = make_user()
    assert _create(me.id, ntype, "homework_submission", 5).link == "/student/profile/homepage"


@pytest.mark.parametrize("ntype", ["help_request", "help_volunteer"])
def test_help_notifications_open_the_help_request(db_session, make_user, ntype):
    me = make_user()
    assert _create(me.id, ntype, "help_request", 5).link == "/student/connections/help/5"


def test_an_explicit_valid_link_wins_over_derivation(db_session, make_user, make_post):
    user = make_user()
    post = make_post(make_user())
    assert _create(user.id, "comment", "post", post.id, link="/custom/page").link == "/custom/page"


def test_no_related_object_means_no_link(db_session, make_user):
    assert _create(make_user().id, "welcome").link is None
