"""
Single serialiser for direct messages.

REST (`/student/messages/conversation/*`), the `new_message` /
`message_sent` socket events and `sync_state` all describe the same
object. They used to build three slightly different dicts (`body` vs
`text_content`, `from_me` present or missing, timestamps with or without a
trailing ``Z``), which the frontend then had to guess at. Everything now
goes through :func:`serialize_message`.
"""
from __future__ import annotations

import datetime as _dt
from typing import Iterable, Optional

from models import MessageReaction, User


def utc_iso(value: Optional[_dt.datetime]) -> Optional[str]:
    """ISO-8601 string that always ends in ``Z`` so browsers parse it as UTC.

    Naive datetimes are treated as UTC (that is how the ``messages`` table
    stores them).
    """
    if value is None:
        return None
    if value.tzinfo is None:
        return value.isoformat() + "Z"
    return value.astimezone(_dt.timezone.utc).replace(tzinfo=None).isoformat() + "Z"


def serialize_user(user: Optional[User]) -> Optional[dict]:
    if user is None:
        return None
    return {
        "id": user.id,
        "username": user.username,
        "name": user.name,
        "avatar": user.avatar,
    }


def build_reactions_map(message_ids: Iterable[int]) -> dict:
    """``{message_id: {reaction_type: {emoji, count, users}}}`` in one query."""
    ids = list(message_ids)
    if not ids:
        return {}
    result: dict = {}
    rows = MessageReaction.query.filter(MessageReaction.message_id.in_(ids)).all()
    for row in rows:
        bucket = result.setdefault(row.message_id, {})
        entry = bucket.setdefault(
            row.reaction_type, {"emoji": row.emoji, "count": 0, "users": []}
        )
        entry["count"] += 1
        entry["users"].append(row.user_id)
    return result


def serialize_message(
    msg,
    viewer_id: int,
    users: Optional[dict] = None,
    reactions: Optional[dict] = None,
) -> dict:
    """Serialise a ``Message`` for ``viewer_id``.

    ``users`` is an optional ``{user_id: User}`` cache and ``reactions`` the
    result of :func:`build_reactions_map`, both to avoid per-row queries.
    """
    sender = (users or {}).get(msg.sender_id) if users else None
    if sender is None:
        sender = User.query.get(msg.sender_id)

    msg_reactions = (reactions or {}).get(msg.id, {})
    # Legacy single-value field kept for older cached clients: the other
    # participant's reaction, if any.
    partner_id = msg.receiver_id if msg.sender_id == viewer_id else msg.sender_id
    legacy_reaction = next(
        (rtype for rtype, entry in msg_reactions.items() if partner_id in entry["users"]),
        None,
    )
    resources = msg.resources if msg.resources else []

    return {
        "id": msg.id,
        "sender_id": msg.sender_id,
        "receiver_id": msg.receiver_id,
        "sender": serialize_user(sender),
        "subject": msg.subject,
        "body": msg.body,
        "status": msg.status,
        "reactions": msg_reactions,
        "reaction_type": legacy_reaction,
        "resources": resources,
        "has_media": bool(resources),
        "media_count": len(resources),
        "sent_at": utc_iso(msg.sent_at),
        "deleted_by_sender": msg.deleted_by_sender,
        "deleted_by_receiver": msg.deleted_by_receiver,
        "is_read": msg.is_read,
        "read_at": utc_iso(msg.read_at),
        "from_me": msg.sender_id == viewer_id,
        "is_deleted": msg.is_deleted,
        "client_temp_id": msg.client_temp_id,
    }
