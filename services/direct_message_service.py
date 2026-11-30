"""
services/direct_message_service.py

Single source of truth for direct-message delete/mark-read logic, shared
between the WebSocket handler (services/websocket_messages.py) and the
REST fallback (routes/student/messages.py). Same motivation and pattern as
services/thread_message_service.py — see that module's docstring for the
full rationale; this one exists because reading messages.py against
websocket_messages.py line-by-line turned up real, not cosmetic, drift:

  - delete_message_for_everyone (REST) had NO 5-minute edit window — WS
    enforces one. REST let the sender delete-for-everyone at any time.
  - delete_message_for_everyone (REST) set ONLY message.is_deleted = True.
    WS sets deleted_by_sender=True, deleted_by_receiver=True, AND rewrites
    body to '[Message deleted]'. This is a genuine DATA-MODEL
    inconsistency, not just a missing broadcast: get_shared_media,
    get_shared_media_count, and get_conversations' unread-count query all
    filter on deleted_by_sender/deleted_by_receiver WITHOUT also checking
    is_deleted — so a message deleted "for everyone" via REST could still
    surface in shared-media listings or unread counts, because those
    queries never look at the flag REST actually set. A message deleted
    via REST and one deleted via WS ended up in different, incompatible
    states in the same table.
  - Neither delete_message_for_everyone nor delete_message (for-me) nor
    mark_message_read nor mark_all_read broadcast anything — a
    WS-connected recipient never saw a REST-driven delete or read-receipt
    reflected live.

Same design as thread_message_service.py: typed exceptions, no
transport-layer opinion, no flask_socketio import, no import of
websocket_messages.py (avoids circular import once that file calls in).
"""

from __future__ import annotations

import datetime
from dataclasses import dataclass, field

from extensions import db
from sqlalchemy import select, union

from models import Connection, Message, MessageReport, MessageUpload

DELETE_FOR_EVERYONE_WINDOW_SECONDS = 300  # 5 minutes, matching the WS handler


class DirectMessageError(Exception):
    code = "error"

    def __init__(self, message: str):
        self.message = message
        super().__init__(message)


class MessageNotFoundError(DirectMessageError):
    code = "message_not_found"


class PermissionDeniedError(DirectMessageError):
    code = "permission_denied"


class DeleteWindowExpiredError(DirectMessageError):
    code = "delete_window_expired"


@dataclass
class DeleteForEveryoneResult:
    message_id: int
    sender_id: int
    receiver_id: int


@dataclass
class DeleteForMeResult:
    message_id: int
    deleted_by: int
    was_sender: bool


@dataclass
class MarkReadResult:
    marked_message_ids: list[int]
    sender_ids_to_notify: dict[int, list[int]]  # {sender_id: [message_id, ...]}
    marked_count: int


def delete_message_for_everyone(*, user_id: int, message_id: int) -> DeleteForEveryoneResult:
    """
    Mirrors MessageWebSocketManager's handle_delete_for_everyone exactly:
    sender-only, within DELETE_FOR_EVERYONE_WINDOW_SECONDS (5 min) of
    sent_at. Sets deleted_by_sender/deleted_by_receiver AND rewrites body
    — NOT is_deleted (see module docstring for why this matters: matching
    WS's data model, not REST's old, incompatible one, is the actual fix
    here, not just adding a broadcast on top of REST's old behavior).

    Raises MessageNotFoundError, PermissionDeniedError, or
    DeleteWindowExpiredError.
    """
    message = Message.query.get(message_id)
    if not message:
        raise MessageNotFoundError("Message not found")
    if message.sender_id != user_id:
        raise PermissionDeniedError("Unauthorized")

    seconds_old = (datetime.datetime.utcnow() - message.sent_at).total_seconds()
    if seconds_old > DELETE_FOR_EVERYONE_WINDOW_SECONDS:
        raise DeleteWindowExpiredError(
            f"Can only delete messages within {DELETE_FOR_EVERYONE_WINDOW_SECONDS // 60} minutes"
        )

    # Reported messages keep their evidence in the report's snapshot (see
    # routes.student.messages.report_message); their uploaded files are kept
    # too, so moderators can still open them. Unreported attachments are
    # removed from storage once the delete is committed.
    has_reports = db.session.query(MessageReport.id).filter(
        MessageReport.message_id == message.id).first() is not None
    attachments = list(message.resources or [])

    message.deleted_by_sender = True
    message.deleted_by_receiver = True
    message.is_deleted = True          # "deleted for everyone" marker (reports/search honour it)
    message.body = "[Message deleted]"
    message.resources = None
    db.session.commit()

    if attachments and not has_reports:
        purge_attachments(attachments)

    return DeleteForEveryoneResult(
        message_id=message_id,
        sender_id=message.sender_id,
        receiver_id=message.receiver_id,
    )


def delete_message_for_me(*, user_id: int, message_id: int) -> DeleteForMeResult:
    """
    Mirrors MessageWebSocketManager's handle_delete_for_me exactly:
    sender-or-receiver, sets the matching deleted_by_* flag only. No time
    window — matches both REST's and WS's existing behavior (neither ever
    enforced one for this action; only delete-for-everyone has a window).

    Raises MessageNotFoundError or PermissionDeniedError.
    """
    message = Message.query.get(message_id)
    if not message:
        raise MessageNotFoundError("Message not found")

    if message.sender_id == user_id:
        message.deleted_by_sender = True
        was_sender = True
    elif message.receiver_id == user_id:
        message.deleted_by_receiver = True
        was_sender = False
    else:
        raise PermissionDeniedError("Unauthorized")

    db.session.commit()

    return DeleteForMeResult(message_id=message_id, deleted_by=user_id, was_sender=was_sender)


def mark_messages_read(*, user_id: int, message_ids: list[int]) -> MarkReadResult:
    """
    Mirrors MessageWebSocketManager's handle_mark_read: bulk-marks the
    given message_ids as read (only those actually addressed to user_id
    and not already read — a stricter, correctness-preserving filter the
    original WS handler already had via its query, kept identical here),
    then groups the marked messages by original sender so the caller can
    notify each sender's room once with just their own message_ids.

    Deliberately accepts a LIST of message_ids (matching the WS handler's
    payload shape) rather than a single message_id, so this one function
    serves both REST callers: mark_message_read (single-id, wraps it in a
    one-item list) and mark_all_read (every currently-unread id from a
    given partner, resolved by the caller before calling this).

    Returns the marked count and, per sender, the ids to notify.

    Raises nothing — an empty or all-already-read message_ids list simply
    yields an empty result, matching both original implementations'
    early-return-on-empty behavior.
    """
    if not message_ids:
        return MarkReadResult(marked_message_ids=[], sender_ids_to_notify={}, marked_count=0)

    to_mark = Message.query.filter(
        Message.id.in_(message_ids),
        Message.receiver_id == user_id,
        Message.is_read == False,
    ).all()

    if not to_mark:
        return MarkReadResult(marked_message_ids=[], sender_ids_to_notify={}, marked_count=0)

    now = datetime.datetime.utcnow()
    sender_map: dict[int, list[int]] = {}
    marked_ids: list[int] = []

    for msg in to_mark:
        msg.is_read = True
        msg.read_at = now
        marked_ids.append(msg.id)
        sender_map.setdefault(msg.sender_id, []).append(msg.id)

    db.session.commit()

    return MarkReadResult(
        marked_message_ids=marked_ids,
        sender_ids_to_notify=sender_map,
        marked_count=len(marked_ids),
    )


# ---------------------------------------------------------------------------
# Unread counting (single definition used by REST and WebSocket)
# ---------------------------------------------------------------------------

def _accepted_partner_ids(user_id: int):
    """Subquery of user ids that have an accepted connection with ``user_id``."""
    as_requester = select(Connection.receiver_id).where(
        Connection.requester_id == user_id, Connection.status == "accepted")
    as_receiver = select(Connection.requester_id).where(
        Connection.receiver_id == user_id, Connection.status == "accepted")
    return union(as_requester, as_receiver).subquery()


def unread_messages_query(user_id: int):
    """Messages ``user_id`` still has to read.

    One definition for the badge, ``/unread-count``, ``unread_count`` socket
    events and the conversation list (they used to disagree): unread,
    addressed to the user, not deleted by either route, and sent by someone
    the user is still connected to (blocked/removed partners don't count).
    """
    partners = _accepted_partner_ids(user_id)
    return Message.query.filter(
        Message.receiver_id == user_id,
        Message.is_read.is_(False),
        Message.is_deleted.is_(False),
        Message.deleted_by_receiver.is_(False),
        Message.sender_id.in_(select(partners.c[0])),
    )


def count_unread(user_id: int) -> int:
    return unread_messages_query(user_id).count()


# ---------------------------------------------------------------------------
# Attachment cleanup
# ---------------------------------------------------------------------------

_CLOUDINARY_RESOURCE_TYPE = {"image": "image", "video": "video", "audio": "video"}


def destroy_attachment(resource: dict) -> bool:
    """Remove one uploaded file from Cloudinary. Never raises.

    True when the file is gone (deleted, or already absent); False when
    storage failed and the caller should retry later.
    """
    import logging

    public_id = resource.get("cloudinary_public_id") if isinstance(resource, dict) else None
    if not public_id:
        return False
    try:
        import cloudinary.uploader as uploader
    except Exception:  # pragma: no cover - cloudinary not installed
        return False
    kind = _CLOUDINARY_RESOURCE_TYPE.get(resource.get("type"), "raw")
    try:
        result = uploader.destroy(public_id, resource_type=kind, invalidate=True)
    except Exception:
        logging.getLogger(__name__).warning(
            "Could not delete Cloudinary asset %s", public_id, exc_info=True)
        return False
    # Cloudinary answers {'result': 'ok'} or {'result': 'not found'}.
    return (result or {}).get("result", "ok") in ("ok", "not found")


def purge_attachments(resources) -> int:
    """Best-effort removal of uploaded files from Cloudinary.

    Never raises: the message is already deleted for the users, and an
    orphaned file is better than failing the delete. Returns how many files
    were removed. Only resources that carry a ``cloudinary_public_id`` (all
    files uploaded through /messages/upload) are touched.
    """
    return sum(1 for r in resources or [] if isinstance(r, dict) and destroy_attachment(r))


# ---------------------------------------------------------------------------
# Attachments must be the sender's own uploads
# ---------------------------------------------------------------------------

class InvalidAttachmentError(DirectMessageError):
    code = "invalid_attachment"


def resolve_uploads(user_id: int, resources: list) -> list:
    """Replace client-supplied attachment dicts with the server's records.

    Each item must reference (``cloudinary_public_id``) a file that
    ``user_id`` uploaded through /messages/resources/upload. The stored
    attachment's url/type/filename/size come from the upload record, never
    from the client, so a message can't point at someone else's file, an
    arbitrary URL, or lie about a file's type. Unattached uploads are marked
    as attached (caller commits together with the message).

    Raises InvalidAttachmentError.
    """
    if not resources:
        return []

    public_ids = [r.get("cloudinary_public_id") for r in resources]
    if not all(public_ids):
        raise InvalidAttachmentError("Attachments must be uploaded first")

    rows = MessageUpload.query.filter(
        MessageUpload.public_id.in_(public_ids),
        MessageUpload.user_id == user_id,
    ).all()
    by_public_id = {row.public_id: row for row in rows}
    if len(by_public_id) != len(set(public_ids)):
        raise InvalidAttachmentError("Attachment not found")

    now = datetime.datetime.utcnow()
    resolved = []
    for public_id in public_ids:
        row = by_public_id[public_id]
        if row.attached_at is None:
            row.attached_at = now
        resolved.append({
            "id": row.resource_id,
            "type": row.resource_type,
            "url": row.url,
            "filename": row.filename,
            "size": row.size,
            "cloudinary_public_id": row.public_id,
        })
    return resolved
