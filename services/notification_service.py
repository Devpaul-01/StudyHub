"""
services/notification_service.py

Thin wrapper around Notification model writes, so the many call sites
across the codebase that each independently did:

    notification = Notification(user_id=..., title=..., body=..., ...)
    db.session.add(notification)

now call a named function instead — one place owns the field list per
notification "type," which is what actually prevents the kind of drift
that caused the badges.py link-format bug (missing f-string prefix) to
ship in the first place.

Per Document 2 §5's convention: these functions call db.session.add(...)
but do NOT commit — the caller's existing transaction (award a badge,
accept a connection, etc.) stays in charge of the commit, exactly like
every other service in this migration.

WebSocket broadcast integration:
  AUDIT BUG-4 FIX (same bug class already fixed in
  routes/student/connections/crud.py, routes/student/homework_system.py,
  and routes/student/study_sessions.py's _emit helper — this file was the
  one remaining call site still using the broken manager): this module
  used to call services.websocket_events.ws_manager, whose init_app/
  register_handlers is never invoked anywhere in the app (see app.py's
  own comment confirming websocket_events.py is unused for
  initialization purposes). That left ws_manager.online_users
  permanently empty and ws_manager.socketio permanently None, so
  _broadcast()'s `if hasattr(ws_manager, "emit_to_user")` branch was
  always taken (the method exists on the class regardless of init
  state) and always iterated zero socket ids — every notification this
  module ever created (badges, level-ups, connection requests/accepts,
  homework help offers/solutions/feedback/cancellations, welcome) was
  correctly persisted to the DB and correctly counted in the unread
  badge, but never actually pushed live to a connected client. This now
  calls services.websocket_messages.message_ws_manager instead — the
  manager that IS genuinely initialized (see app.py's init_message_websocket)
  and already correctly wired for cross-instance delivery via
  message_queue — using the same emit_to_user(user_id, event_name, data)
  signature, so this is a drop-in swap identical to the fix already
  applied at the three sibling call sites above.
"""

from __future__ import annotations

import logging
import re

from sqlalchemy import and_, event, or_
from sqlalchemy.orm import Session

from extensions import db
from models import Notification, Badge, User, Connection, ConnectionStatus, Comment, PostFollow
from services import notification_types

logger = logging.getLogger(__name__)

# Whitespace, control characters and backslashes never belong in an app link.
_UNSAFE_LINK_CHARS = re.compile(r"[\\\s\x00-\x1f\x7f]")
_MAX_LINK_LENGTH = 200  # notifications.link is String(200)


def _safe_link(link: str | None) -> str | None:
    """
    Return `link` only if it is a same-origin, app-relative path ("/x/y?z#w").

    Notification links are rendered into the page and navigated to on click, so
    anything else (absolute URLs, protocol-relative "//host", "javascript:",
    backslash tricks, control characters) is dropped rather than stored
    (audit NOTIF-01). static/js/notification/notification.utils.js applies the
    same rules on the client.
    """
    if link is None:
        return None
    value = link.strip() if isinstance(link, str) else ""
    if (
        not value
        or not value.startswith("/")
        or value.startswith("//")
        or len(value) > _MAX_LINK_LENGTH
        or _UNSAFE_LINK_CHARS.search(value)
    ):
        logger.warning("Dropping unsafe notification link: %r", link)
        return None
    return value


def _notifications_enabled(user_id: int) -> bool:
    """
    False only when the recipient explicitly turned notifications off
    (notification_settings["enable_notification"] is False). A missing user,
    NULL settings or a missing key all mean "enabled" — the default.
    """
    settings = db.session.query(User.notification_settings).filter(User.id == user_id).scalar()
    if not isinstance(settings, dict):
        return True
    return settings.get("enable_notification", True) is not False


_APP_HOME = "/student/profile/homepage"


def _derive_link(user_id: int, notification_type: str, related_type: str | None, related_id: int | None) -> str | None:
    """
    Where clicking a notification should go, from what it is about.

    Almost every producer passed no link, so clicking only marked the card read;
    the two that did pointed at pages that do not exist (/help-request/<id>,
    /student/badges/) (audit NOTIF-10). The targets here are real routes:
    /student/posts/view/<id>, /student/threads/view/<id>,
    /student/connections/help/<id>, /student/profile/view/<username> and the
    app home.
    """
    if notification_type in notification_types.NO_LINK_TYPES:
        return None
    if notification_type in notification_types.APP_HOME_TYPES:
        return _APP_HOME
    if related_type is None or related_id is None:
        return None

    if related_type == "post":
        return f"/student/posts/view/{related_id}"
    if related_type == "comment":
        post_id = db.session.query(Comment.post_id).filter(Comment.id == related_id).scalar()
        return f"/student/posts/view/{post_id}" if post_id else None
    if related_type == "thread":
        return f"/student/threads/view/{related_id}"
    if related_type == "help_request":
        # Same route the connections code links to explicitly (HELP_REQUEST_LINK).
        return f"/student/connections/help/{related_id}"
    if related_type in ("user", "badge"):
        # A user notification opens that person's profile; a badge opens the
        # recipient's own profile, where their badges are shown.
        profile_id = related_id if related_type == "user" else user_id
        username = db.session.query(User.username).filter(User.id == profile_id).scalar()
        return f"/student/profile/view/{username}" if username else None
    return None


def _recipient_blocked_actor(recipient_id: int, actor_id: int) -> bool:
    """True if `recipient_id` has blocked `actor_id` (either direction of the
    Connection row; blocked_by_id says who did the blocking)."""
    return (
        db.session.query(Connection.id)
        .filter(
            Connection.status == ConnectionStatus.BLOCKED.value,
            Connection.blocked_by_id == recipient_id,
            or_(
                and_(Connection.requester_id == recipient_id, Connection.receiver_id == actor_id),
                and_(Connection.requester_id == actor_id, Connection.receiver_id == recipient_id),
            ),
        )
        .first()
        is not None
    )


# ============================================================================
# WEBSOCKET BROADCAST (best-effort — never blocks or fails the caller)
# ============================================================================

_PENDING_PUSHES_KEY = "notification_service.pending_pushes"


def _emit(user_id: int, payload: dict) -> None:
    """
    Best-effort real-time push of a committed notification.

    Uses services.websocket_messages.message_ws_manager — see the
    "AUDIT BUG-4 FIX" note in this module's docstring for why this no
    longer goes through services.websocket_events.ws_manager (that
    manager is never initialized anywhere in the app, so every call
    through it was a silent no-op). Failures are swallowed and logged —
    a notification that fails to push in real time still exists as a row
    and shows up the next time the client fetches the list, so this must
    never raise into the caller.
    """
    try:
        from services.websocket_messages import message_ws_manager

        message_ws_manager.emit_to_user(user_id, "new_notification", payload)
    except Exception as exc:
        logger.warning(f"Notification broadcast failed (non-critical): {exc}")


def _queue_push(user_id: int, notification: Notification) -> None:
    """
    Remember a push to send once the surrounding transaction COMMITS.

    Pushing straight from notify() announced notifications to clients before the
    caller's transaction had committed. If it then rolled back, the client was
    left with a card for a row that never existed (audit NOTIF-16). Each queued
    push remembers the (sub)transaction it was created in so a rolled-back
    SAVEPOINT drops only its own pushes.
    """
    payload = {
        "id": notification.id,
        "title": notification.title,
        "body": notification.body,
        "type": notification.notification_type,
        "link": notification.link,
        "related_type": notification.related_type,
        "related_id": notification.related_id,
        "created_at": notification.created_at.isoformat() if notification.created_at else None,
    }
    session = db.session()
    transaction = session.get_nested_transaction() or session.get_transaction()
    session.info.setdefault(_PENDING_PUSHES_KEY, []).append((transaction, user_id, payload))


def _enqueue_push(user_id: int, payload: dict) -> None:
    """
    Hand a committed notification to the push worker. No-op unless Firebase is
    configured in this process. Carries plain values only (no token), never
    blocks the request on Firebase and never raises into the caller.
    """
    try:
        from services.push_notifications import PushNotificationService
        if not PushNotificationService.is_enabled():
            return
        from services.job_queue import push_queue
        from services.jobs.job_specs import PUSH_DELIVERY_RETRY
        from services.jobs.push_jobs import deliver_push_notification_job
        push_queue.enqueue(
            deliver_push_notification_job,
            user_id, payload["title"], payload["body"], payload["link"],
            payload["type"], payload["id"],
            retry=PUSH_DELIVERY_RETRY,
        )
    except Exception as exc:
        logger.warning(f"Push enqueue failed (non-critical): {exc}")


@event.listens_for(Session, "after_commit")
def _send_queued_pushes(session) -> None:
    # SQLAlchemy also fires after_commit when a SAVEPOINT is released; that is
    # not a real commit yet - the outer transaction can still roll back.
    if session.in_nested_transaction():
        return
    for _transaction, user_id, payload in session.info.pop(_PENDING_PUSHES_KEY, ()):
        _emit(user_id, payload)
        _enqueue_push(user_id, payload)


@event.listens_for(Session, "after_soft_rollback")
def _drop_rolled_back_pushes(session, previous_transaction) -> None:
    pending = session.info.get(_PENDING_PUSHES_KEY)
    if not pending:
        return

    def rolled_back(transaction) -> bool:
        while transaction is not None:
            if transaction is previous_transaction:
                return True
            transaction = transaction.parent
        return False

    remaining = [item for item in pending if not rolled_back(item[0])]
    if remaining:
        session.info[_PENDING_PUSHES_KEY] = remaining
    else:
        session.info.pop(_PENDING_PUSHES_KEY, None)


# ============================================================================
# GENERIC ENTRY POINT
# ============================================================================

def notify(
    user_id: int,
    title: str,
    body: str,
    notification_type: str,
    *,
    related_type: str | None = None,
    related_id: int | None = None,
    link: str | None = None,
    actor_id: int | None = None,
    dedupe: bool = False,
) -> Notification | None:
    """
    Create a notification and queue its live push. Does not commit —
    caller's transaction owns that, same as every other service function. The
    WebSocket push is sent only after that transaction commits and is dropped
    if it rolls back (audit NOTIF-16).

    Returns None, creating nothing, when the recipient has switched
    notifications off in their settings (audit NOTIF-05: the setting used to
    be applied only when listing, so rows, counters and live pushes kept
    happening for users who had opted out). No caller uses the return value.

    `actor_id` is the user whose action caused this notification, when there
    is one. If the recipient has blocked that user, nothing is created
    (audit NOTIF-12: blocking used to stop only connection requests, so a
    blocked user could still comment, like and @mention the person who
    blocked them and generate notifications for them). Pass it from every
    producer that has a human actor; system notifications (badges, welcome,
    level-ups) have none. It is stored on the row.

    With dedupe=True, nothing is created if this actor already caused a
    notification of the same type about the same object for this recipient
    (audit NOTIF-13: like -> unlike -> like created a new notification each
    time). Use it for idempotent events such as likes, not for events where
    every occurrence matters, such as comments.

    Use this directly for one-off notifications; use the named
    notify_*() functions below for the notification "templates" that are
    repeated across many call sites, so the field list for each type only
    exists in one place.

    There is deliberately no unread counter here: the unread count is an
    indexed COUNT(*) on the notifications table (GET /profile/notifications/
    unread-count), so it can never drift from the rows (audit NOTIF-08).
    """
    if not _notifications_enabled(user_id):
        return None
    if actor_id is not None and actor_id != user_id and _recipient_blocked_actor(user_id, actor_id):
        return None

    if dedupe and actor_id is not None and related_type is not None and related_id is not None:
        already = (
            db.session.query(Notification.id)
            .filter(
                Notification.user_id == user_id,
                Notification.notification_type == notification_type,
                Notification.related_type == related_type,
                Notification.related_id == related_id,
                Notification.actor_id == actor_id,
            )
            .first()
        )
        if already:
            return None

    notification = Notification(
        user_id=user_id,
        actor_id=actor_id,
        title=title,
        body=body,
        notification_type=notification_type,
        related_type=related_type,
        related_id=related_id,
        link=_safe_link(link) or _derive_link(user_id, notification_type, related_type, related_id),
    )
    db.session.add(notification)
    db.session.flush()  # populate notification.id/created_at for the push payload

    _queue_push(user_id, notification)  # sent after the caller's commit

    return notification


# ============================================================================
# NAMED TEMPLATES  (one per genuinely-repeated notification shape)
# ============================================================================

def notify_badge_earned(user_id: int, badge: Badge) -> Notification:
    """
    Badge-earned notification. Extracted from badges.py::check_and_award_badge.

    The link is derived by notify() (the recipient's profile). The old
    /student/badges/#badge-N link pointed at a page that does not exist.
    """
    return notify(
        user_id=user_id,
        title=f"Badge Earned: {badge.name}!",
        body=f"{badge.icon} {badge.description}",
        notification_type="badge_earned",
        related_type="badge",
        related_id=badge.id,
    )


def notify_level_up(user_id: int, new_level: dict) -> Notification:
    """
    Reputation level-up notification.

    Not yet called from any of the currently-migrated route files (none
    of badges.py/leaderboard.py/analytics.py currently construct this
    notification inline), but specified here per Document 2 §3.1 /§3.9 so
    reputation_service.award_reputation has a stable named function to
    call once that service is wired in.
    """
    level_name = new_level.get("name", "a new level")
    icon = new_level.get("icon", "🎉")
    return notify(
        user_id=user_id,
        title=f"{icon} Level Up: {level_name}!",
        body=f"You've reached the {level_name} reputation level. Keep it up!",
        notification_type="reputation_level_up",
        related_type="user",
        related_id=user_id,
    )


def notify_connection_request(user_id: int, requester_name: str, requester_id: int) -> Notification:
    """New connection request received. Extracted from connections.py."""
    return notify(
        user_id=user_id,
        title="New Connection Request",
        body=f"{requester_name} wants to connect with you",
        notification_type="connection_request",
        related_type="user",
        related_id=requester_id,
        actor_id=requester_id,
    )


def notify_connection_accepted(user_id: int, accepter_name: str, accepter_id: int) -> Notification:
    """Connection request accepted. Extracted from connections.py (several call sites)."""
    return notify(
        user_id=user_id,
        title="Connection Accepted",
        body=f"{accepter_name} accepted your connection request",
        notification_type="connection_accepted",
        related_type="user",
        related_id=accepter_id,
        actor_id=accepter_id,
    )


def notify_instant_connection(user_id: int, other_name: str, other_id: int, compatibility_score: int, *, is_receiver: bool) -> Notification:
    """
    Instant (auto-accepted, >=70% compatibility) connection notification.
    Extracted from connections.py::send_connection_request. Body text
    differs slightly between the two parties in the original code, so
    `is_receiver` picks the matching copy.
    """
    if is_receiver:
        title = f"🎉 Instant Connection with {other_name}"
        body = f"You're {compatibility_score}% compatible! Start chatting now."
    else:
        title = f"🎉 Instantly Connected with {other_name}"
        body = f"High compatibility match ({compatibility_score}%)! Start chatting now."

    return notify(
        user_id=user_id,
        title=title,
        body=body,
        notification_type="instant_connection",
        related_type="user",
        related_id=other_id,
        actor_id=other_id,
    )


def notify_homework_help_offer(user_id: int, helper_name: str, assignment_title: str, submission_id: int) -> Notification:
    """Someone offered to help with an assignment. Extracted from homework_system.py."""
    return notify(
        user_id=user_id,
        title="Someone wants to help! 🎓",
        body=f"{helper_name} offered to help with '{assignment_title}'",
        notification_type="homework_help_offer",
        related_type="homework_submission",
        related_id=submission_id,
    )


def notify_homework_solution_submitted(user_id: int, helper_name: str, assignment_title: str, submission_id: int) -> Notification:
    """Solution submitted for review. Extracted from homework_system.py."""
    return notify(
        user_id=user_id,
        title="Solution received! 📝",
        body=f"{helper_name} submitted a solution for '{assignment_title}'",
        notification_type="homework_solution_submitted",
        related_type="homework_submission",
        related_id=submission_id,
    )


def notify_homework_feedback_received(user_id: int, requester_name: str, assignment_title: str) -> Notification:
    """Feedback given on a submitted solution. Extracted from homework_system.py."""
    return notify(
        user_id=user_id,
        title="Feedback received! 🎉",
        body=f"{requester_name} reviewed your solution for '{assignment_title}'",
        notification_type="homework_feedback_received",
    )


def notify_homework_help_cancelled(user_id: int, canceller_name: str, assignment_title: str, *, canceller_is_requester: bool) -> Notification:
    """
    Help request cancelled/withdrawn. Extracted from
    homework_system.py::cancel_help_request — body text differs depending
    on which side cancelled.
    """
    if canceller_is_requester:
        body = f"{canceller_name} cancelled the help request for '{assignment_title}'"
    else:
        body = f"{canceller_name} can no longer help with '{assignment_title}'"

    return notify(
        user_id=user_id,
        title="Help request cancelled",
        body=body,
        notification_type="homework_help_cancelled",
    )


def notify_welcome(user_id: int, name: str, *, features_link: str, rich: bool = False) -> Notification:
    """
    Welcome notification on registration. Extracted from auth.py (register()
    and google_callback() each construct a slightly different body — `rich`
    picks the fuller feature-list copy used by register(); Google signup
    uses the short version).
    """
    if rich:
        body = (
            f"Welcome @{name}! 🎓\n\n"
            "Discover what makes StudyHub special:\n\n"
            "📚 Smart Q&A - Get help from peers and experts\n"
            "🧵 Study Threads - Join private study groups\n"
            "🏆 Earn Badges - Showcase your achievements\n"
            "📊 Track Progress - GitHub-style activity heatmaps\n\n"
            "Ready to start? Complete your profile and ask your first question!\n\n"
            "💡 Pro tip: Be helpful to earn reputation points and unlock badges!"
        )
    else:
        body = f"Welcome {name}! 🎓 Complete your profile to find the perfect study partners."

    return notify(
        user_id=user_id,
        title="🎉 Welcome to StudyHub!",
        body=body,
        notification_type="welcome",
        related_type="user",
        related_id=user_id,
        link=features_link,
    )


# Upper bound per event so one popular post cannot turn a single comment into an
# unbounded burst of inserts inside the request.
POST_FOLLOWER_NOTIFY_LIMIT = 100


def notify_post_followers(
    post_id: int,
    post_title: str,
    actor_id: int,
    actor_name: str,
    *,
    kind: str,
    exclude_user_ids=(),
) -> int:
    """
    Notify the people who follow a post (PostFollow) about new activity on it.

    Following a post promised notifications - PostFollow.notify_on_comment and
    notify_on_solution existed and were never read, so nothing was ever sent
    (audit NOTIF-24). kind is "comment" or "solution". The actor and anyone in
    exclude_user_ids (people already notified about the same event another way,
    e.g. the post's author) are skipped. Returns how many were notified.
    """
    if kind not in ("comment", "solution"):
        raise ValueError(f"unknown follow event: {kind!r}")
    flag = PostFollow.notify_on_comment if kind == "comment" else PostFollow.notify_on_solution
    skip = {actor_id, *exclude_user_ids}

    follower_ids = [
        row.student_id
        for row in PostFollow.query.filter(
            PostFollow.post_id == post_id,
            flag.is_(True),
            PostFollow.student_id.notin_(skip),
        ).order_by(PostFollow.id).limit(POST_FOLLOWER_NOTIFY_LIMIT)
    ]

    if kind == "comment":
        title = f"{actor_name} commented on a post you follow"
        notification_type = "post_follow_comment"
    else:
        title = "A solution was accepted on a post you follow"
        notification_type = "post_follow_solution"
    notified = 0
    for follower_id in follower_ids:
        created = notify(
            user_id=follower_id,
            title=title,
            body=f'"{post_title}"',
            notification_type=notification_type,
            related_type="post",
            related_id=post_id,
            actor_id=actor_id,
        )
        notified += 1 if created is not None else 0
    return notified
