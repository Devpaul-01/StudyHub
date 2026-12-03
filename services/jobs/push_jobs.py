"""
Push delivery job (audit NOTIF-17).

Runs on the worker. notification_service.notify() enqueues one job per committed
notification after the caller's commit, so the web request never waits on
Firebase, nothing is pushed for a transaction that rolled back, and a transient
Firebase failure is retried by RQ instead of being lost.
"""
import logging

from extensions import db
from models import User
from services.push_notifications import (
    FAILED, UNREGISTERED, PushNotificationService,
)

logger = logging.getLogger(__name__)


def deliver_push_notification_job(
    user_id: int, title: str, body: str, link: str | None,
    notification_type: str, notification_id: int,
) -> str:
    """
    Push one notification to the user's registered device.

    Plain-value arguments only (RQ serialises them). The token is read fresh here,
    so a token cleared at logout or replaced by a newer registration is respected
    and none is ever stored in the queue. A dead token is removed, so it is not
    tried again on every future notification. A transient failure raises so RQ
    retries it within PUSH_DELIVERY_RETRY.
    """
    token = db.session.query(User.fcm_token).filter(User.id == user_id).scalar()
    if not token:
        return "no_token"

    result = PushNotificationService.send_to_token(
        token, title, body,
        data={
            "link": link,
            "type": notification_type,
            "notification_id": notification_id,
        },
    )

    if result == UNREGISTERED:
        # Only clear it if it is still the token that failed: the user may have
        # registered a new one while this job was waiting.
        User.query.filter(User.id == user_id, User.fcm_token == token).update(
            {"fcm_token": None}, synchronize_session=False
        )
        db.session.commit()
        logger.info("[PUSH_TOKEN_PRUNED] user_id=%s", user_id)
    elif result == FAILED:
        raise RuntimeError(f"push delivery failed for user {user_id}")

    return result
