"""
Push delivery job (audit NOTIF-17).

Runs on the worker. notification_service.notify() enqueues one job per committed
notification after the caller's commit, so the web request never waits on
Firebase, nothing is pushed for a transaction that rolled back, and a transient
Firebase failure is retried by RQ instead of being lost.
"""
import logging

from extensions import db
from models import PushToken
from services.push_notifications import (
    FAILED, SENT, UNREGISTERED, PushNotificationService,
)

logger = logging.getLogger(__name__)


def deliver_push_notification_job(
    user_id: int, title: str, body: str, link: str | None,
    notification_type: str, notification_id: int,
) -> str:
    """
    Push one notification to every device the user has registered.

    Plain-value arguments only (RQ serialises them). Tokens are read fresh here, so one removed at
    logout or switched off since the job was queued is respected, and none is ever stored in the
    queue. A dead token is removed so it is not tried again on every future notification.

    Retrying re-sends to every device, so a transient failure raises (and RQ retries within
    PUSH_DELIVERY_RETRY) only when nothing was delivered at all; a partial success is logged and not
    retried, so a device that already got the notification is not sent it twice.
    """
    # Snapshot (id, token) first: a commit inside the loop expires ORM rows, and the token a send
    # was attempted with must still be the one compared when pruning.
    tokens = [(r.id, r.token) for r in PushToken.query.filter_by(user_id=user_id).all()]
    if not tokens:
        return "no_token"

    data = {"link": link, "type": notification_type, "notification_id": notification_id}
    results = []
    for row_id, token in tokens:
        result = PushNotificationService.send_to_token(token, title, body, data=data)
        results.append(result)
        if result == UNREGISTERED:
            # Delete by id and token so a row re-registered meanwhile is not removed.
            PushToken.query.filter_by(id=row_id, token=token).delete(synchronize_session=False)
            db.session.commit()
            logger.info("[PUSH_TOKEN_PRUNED] user_id=%s", user_id)

    if SENT in results:
        if FAILED in results:
            logger.warning("[PUSH_PARTIAL] user_id=%s some devices failed; not retrying", user_id)
        return SENT
    if FAILED in results:
        raise RuntimeError(f"push delivery failed for user {user_id}")
    return UNREGISTERED
