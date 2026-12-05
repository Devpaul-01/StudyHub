"""
services/thread_read_state.py
=============================
One source of truth for "what has this member read" in a thread (TH-18).

Read state is a per-member, monotonic POINTER: ThreadMember.last_read_message_id.
A message is unread for a member when its id is greater than the pointer, it was
sent by someone else and it is not deleted. Replaces three overlapping
mechanisms (a timestamp that raced with arriving messages, a per-message status
flipped by the first reader, and a per-user receipt table that only recorded
the first reader and was never read).
"""

from __future__ import annotations

import datetime

from sqlalchemy import and_, case, func

from models import ThreadMember, ThreadMessage, db


def advance_read_pointer(thread_id: int, user_id: int, up_to_message_id: int | None) -> bool:
    """
    Move the member's read pointer forward (never backwards) to
    `up_to_message_id`. Returns True when a row was updated. The caller commits.
    The pointer is the id seen by the caller, not "now", so a message that
    arrives while the caller is marking as read stays unread.
    """
    if not up_to_message_id:
        return False
    updated = ThreadMember.query.filter(
        ThreadMember.thread_id == thread_id,
        ThreadMember.student_id == user_id,
        db.or_(
            ThreadMember.last_read_message_id.is_(None),
            ThreadMember.last_read_message_id < up_to_message_id,
        ),
    ).update(
        {
            ThreadMember.last_read_message_id: up_to_message_id,
            ThreadMember.last_read_at: datetime.datetime.utcnow(),
        },
        synchronize_session=False,
    )
    return updated > 0


def newest_message_id(thread_id: int) -> int | None:
    return db.session.query(func.max(ThreadMessage.id)).filter(
        ThreadMessage.thread_id == thread_id,
        ThreadMessage.is_deleted == False,  # noqa: E712
    ).scalar()


def unread_counts(user_id: int) -> dict[int, int]:
    """thread_id -> unread count for every thread the user is a member of (one query)."""
    rows = (
        db.session.query(ThreadMessage.thread_id, func.count(ThreadMessage.id))
        .join(
            ThreadMember,
            and_(
                ThreadMember.thread_id == ThreadMessage.thread_id,
                ThreadMember.student_id == user_id,
            ),
        )
        .filter(
            ThreadMessage.id > func.coalesce(ThreadMember.last_read_message_id, 0),
            ThreadMessage.sender_id != user_id,
            ThreadMessage.is_deleted == False,  # noqa: E712
        )
        .group_by(ThreadMessage.thread_id)
        .all()
    )
    return {thread_id: count for thread_id, count in rows}
