"""
Push delivery (audit NOTIF-04 / NOTIF-17): the worker job prunes dead tokens and
retries transient failures, notify() enqueues one job per COMMITTED notification
and only when Firebase is configured, and startup really initialises Firebase.
"""
from unittest.mock import patch

import pytest

from extensions import db
from models import User
from services import notification_service, push_notifications
from services.jobs.push_jobs import deliver_push_notification_job
from services.push_notifications import PushNotificationService

pytestmark = pytest.mark.integration


@pytest.fixture(autouse=True)
def _reset_push_state():
    original = PushNotificationService._initialized
    PushNotificationService._initialized = False
    yield
    PushNotificationService._initialized = original


def _send(user_id, **kw):
    args = dict(title="T", body="B", link="/student/posts/view/1", notification_type="comment", notification_id=5)
    args.update(kw)
    return deliver_push_notification_job(user_id, args["title"], args["body"], args["link"],
                                         args["notification_type"], args["notification_id"])


# --- the worker job ----------------------------------------------------------

def test_job_without_a_token_does_nothing(db_session, make_user):
    user = make_user()
    with patch.object(PushNotificationService, "send_to_token") as send:
        assert _send(user.id) == "no_token"
    send.assert_not_called()


def test_job_sends_the_current_token_with_link_type_and_id(db_session, make_user):
    user = make_user()
    user.fcm_token = "tok-1"
    db_session.commit()
    with patch.object(PushNotificationService, "send_to_token", return_value="sent") as send:
        assert _send(user.id) == "sent"
    token, title, body = send.call_args.args[:3]
    assert (token, title, body) == ("tok-1", "T", "B")
    assert send.call_args.kwargs["data"] == {
        "link": "/student/posts/view/1", "type": "comment", "notification_id": 5,
    }


def test_job_removes_a_dead_token(db_session, make_user):
    user = make_user()
    user.fcm_token = "dead"
    db_session.commit()
    with patch.object(PushNotificationService, "send_to_token", return_value="unregistered"):
        assert _send(user.id) == "unregistered"
    db_session.expire_all()
    assert db.session.get(User, user.id).fcm_token is None


def test_job_keeps_a_token_that_was_replaced_while_it_ran(db_session, make_user):
    """The user registered a fresh token meanwhile: don't wipe it."""
    user = make_user()
    user.fcm_token = "old"
    db_session.commit()

    def replace_then_report_dead(token, *a, **k):
        User.query.filter_by(id=user.id).update({"fcm_token": "new"})
        db.session.commit()
        return "unregistered"

    with patch.object(PushNotificationService, "send_to_token", side_effect=replace_then_report_dead):
        _send(user.id)
    db_session.expire_all()
    assert db.session.get(User, user.id).fcm_token == "new"


def test_job_raises_on_transient_failure_so_the_queue_retries(db_session, make_user):
    user = make_user()
    user.fcm_token = "tok"
    db_session.commit()
    with patch.object(PushNotificationService, "send_to_token", return_value="failed"):
        with pytest.raises(RuntimeError):
            _send(user.id)


# --- enqueue from the funnel ---------------------------------------------------

@pytest.fixture
def queue():
    with patch("services.job_queue.push_queue") as q:
        yield q


def test_nothing_is_enqueued_when_firebase_is_not_configured(db_session, make_user, queue):
    user = make_user()
    with patch("services.websocket_messages.message_ws_manager"):
        notification_service.notify(user.id, "t", "b", "like")
        db_session.commit()
    queue.enqueue.assert_not_called()


def test_one_job_is_enqueued_after_commit_with_plain_values(db_session, make_user, queue):
    PushNotificationService._initialized = True
    user = make_user()
    user.fcm_token = "tok-secret"
    with patch("services.websocket_messages.message_ws_manager"):
        note = notification_service.notify(user.id, "Title", "Body", "like", related_type="post", related_id=3)
        queue.enqueue.assert_not_called()          # not before the commit
        db_session.commit()

    queue.enqueue.assert_called_once()
    args = queue.enqueue.call_args
    assert args.args[0] is deliver_push_notification_job
    assert args.args[1:] == (user.id, "Title", "Body", "/student/posts/view/3", "like", note.id)
    assert "tok-secret" not in repr(args), "the device token must never be put on the queue"
    assert args.kwargs["retry"] is not None


def test_nothing_is_enqueued_for_a_rolled_back_transaction(db_session, make_user, queue):
    PushNotificationService._initialized = True
    user = make_user()
    db_session.commit()
    with patch("services.websocket_messages.message_ws_manager"):
        notification_service.notify(user.id, "t", "b", "like")
        db_session.rollback()
        db_session.commit()
    queue.enqueue.assert_not_called()


def test_users_who_disabled_notifications_get_no_push_job(db_session, make_user, queue):
    PushNotificationService._initialized = True
    user = make_user()
    user.notification_settings = {"enable_notification": False}
    db_session.commit()
    with patch("services.websocket_messages.message_ws_manager"):
        notification_service.notify(user.id, "t", "b", "like")
        db_session.commit()
    queue.enqueue.assert_not_called()


def test_a_broken_queue_never_breaks_the_request(db_session, make_user, queue):
    PushNotificationService._initialized = True
    queue.enqueue.side_effect = ConnectionError("redis down")
    user = make_user()
    with patch("services.websocket_messages.message_ws_manager"):
        notification_service.notify(user.id, "t", "b", "like")
        db_session.commit()  # must not raise
    assert user.id
