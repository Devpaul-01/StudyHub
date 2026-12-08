"""
services/thread_service.py
==========================
Single place where a Thread row is created and where thread payload fields are
validated (audit TH-03, TH-16, TH-29).

Before this module existed there were three creation paths
(posts.create_post, /threads/create, /threads/create-standalone) with different
validation, different defaults and different policies:

  - create_post inserted a Thread but never the creator's ThreadMember row
  - /threads/create read `post_id` but never stored it, ignored the `avatar`
    key the frontend sends, had no weekly cap and no connection requirement
  - /threads/create-standalone had the weekly cap but did not coerce types
  - duplicate member ids raised UNIQUE violations, unbounded id lists were
    walked one User.get() at a time

Everything now goes through create_thread_row(); callers commit.
"""

from __future__ import annotations

import datetime
from dataclasses import dataclass, field

from sqlalchemy import and_, or_

from models import (
    Connection, Post, StudentProfile, Thread, ThreadMember, User, db,
)
from services.badge_triggers import schedule_badge_check

MIN_TITLE_LEN        = 5
MAX_TITLE_LEN        = 200
MAX_DESCRIPTION_LEN  = 2000
MAX_TAGS             = 5
MAX_TAG_LEN          = 30
MIN_MEMBERS          = 2
MAX_MEMBERS          = 50
DEFAULT_MAX_MEMBERS  = 10
MAX_THREADS_PER_WEEK = 3
MAX_AVATAR_URL_LEN   = 300


class ThreadValidationError(ValueError):
    """Raised for invalid client input. `status` is the HTTP status to use."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


# ── field validators ─────────────────────────────────────────────────────────

def clean_title(raw, *, required: bool = True) -> str:
    title = raw.strip() if isinstance(raw, str) else ""
    if not title:
        if required:
            raise ThreadValidationError("Thread title is required")
        return ""
    if len(title) < MIN_TITLE_LEN:
        raise ThreadValidationError(f"Title too short (minimum {MIN_TITLE_LEN} characters)")
    if len(title) > MAX_TITLE_LEN:
        raise ThreadValidationError(f"Title too long (maximum {MAX_TITLE_LEN} characters)")
    return title


def clean_description(raw, default: str = "") -> str:
    if raw is None:
        return default
    if not isinstance(raw, str):
        raise ThreadValidationError("Description must be text")
    text = raw.strip()
    if len(text) > MAX_DESCRIPTION_LEN:
        raise ThreadValidationError(
            f"Description too long (maximum {MAX_DESCRIPTION_LEN} characters)"
        )
    return text or default


def clean_tags(raw) -> list[str]:
    """At most MAX_TAGS short, unique, non-empty strings. Anything else is dropped."""
    if not isinstance(raw, list):
        return []
    tags: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            continue
        tag = item.strip()[:MAX_TAG_LEN]
        key = tag.lower()
        if tag and key not in seen:
            seen.add(key)
            tags.append(tag)
        if len(tags) >= MAX_TAGS:
            break
    return tags


def coerce_max_members(raw, default: int = DEFAULT_MAX_MEMBERS) -> int:
    """Accepts ints and numeric strings; None/'' fall back to `default`."""
    if raw is None or raw == "":
        return default
    if isinstance(raw, bool):
        raise ThreadValidationError("max_members must be a number")
    try:
        value = int(raw)
    except (TypeError, ValueError):
        raise ThreadValidationError("max_members must be a number")
    if value < MIN_MEMBERS or value > MAX_MEMBERS:
        raise ThreadValidationError(
            f"Max members must be between {MIN_MEMBERS} and {MAX_MEMBERS}"
        )
    return value


def clean_id_list(raw, *, field_name: str = "member_ids", max_items: int = MAX_MEMBERS) -> list[int]:
    """Positive ints, de-duplicated, order preserved, bounded in size."""
    if raw is None or raw == []:
        return []
    if not isinstance(raw, list):
        raise ThreadValidationError(f"{field_name} must be an array")
    if len(raw) > max_items:
        raise ThreadValidationError(f"{field_name} can contain at most {max_items} ids")
    ids: list[int] = []
    seen: set[int] = set()
    for item in raw:
        if isinstance(item, bool):
            raise ThreadValidationError(f"{field_name} must contain integers")
        try:
            value = int(item)
        except (TypeError, ValueError):
            raise ThreadValidationError(f"{field_name} must contain integers")
        if value > 0 and value not in seen:
            seen.add(value)
            ids.append(value)
    return ids


def clean_avatar_url(raw) -> str | None:
    """
    Accepts the URL string (`resource`) or the {url, ...} object the feed
    uploader produces (`avatar`). Only https URLs are stored.
    """
    if isinstance(raw, dict):
        raw = raw.get("url")
    if not raw:
        return None
    if not isinstance(raw, str):
        raise ThreadValidationError("Invalid avatar")
    url = raw.strip()
    if len(url) > MAX_AVATAR_URL_LEN or not url.lower().startswith("https://"):
        raise ThreadValidationError("Invalid avatar URL")
    return url


# ── policies ─────────────────────────────────────────────────────────────────

def _serialize_creations(user_id: int) -> None:
    """
    TH-14: concurrent creates by the same user could all pass the count check
    below. On PostgreSQL take a transaction-scoped advisory lock keyed by the
    user so the check-then-insert is serialized (released at commit/rollback).
    No-op on other dialects (tests use SQLite, which is single-writer).
    """
    try:
        if db.engine.dialect.name == "postgresql":
            db.session.execute(
                db.text("SELECT pg_advisory_xact_lock(:k1, :k2)"),
                {"k1": 7301, "k2": int(user_id)},
            )
    except Exception:  # noqa: BLE001 - never block creation on the lock itself
        pass


def enforce_weekly_cap(user_id: int) -> None:
    _serialize_creations(user_id)
    week_ago = datetime.datetime.utcnow() - datetime.timedelta(days=7)
    recent = Thread.query.filter(
        Thread.creator_id == user_id,
        Thread.created_at >= week_ago,
    ).count()
    if recent >= MAX_THREADS_PER_WEEK:
        raise ThreadValidationError(
            f"You can only create {MAX_THREADS_PER_WEEK} threads per week", 429
        )


def _connected_approved_users(creator_id: int, candidate_ids: list[int]) -> list[User]:
    """Approved users that have an accepted connection with the creator (one query each)."""
    if not candidate_ids:
        return []
    connected_ids = set()
    for c in Connection.query.filter(
        Connection.status == "accepted",
        or_(
            and_(Connection.requester_id == creator_id, Connection.receiver_id.in_(candidate_ids)),
            and_(Connection.receiver_id == creator_id, Connection.requester_id.in_(candidate_ids)),
        ),
    ).all():
        connected_ids.add(c.receiver_id if c.requester_id == creator_id else c.requester_id)
    if not connected_ids:
        return []
    users = User.query.filter(
        User.id.in_(connected_ids), User.status == "approved"
    ).all()
    by_id = {u.id: u for u in users}
    return [by_id[i] for i in candidate_ids if i in by_id]


# ── creation ─────────────────────────────────────────────────────────────────

@dataclass
class CreatedThread:
    thread: Thread
    added_members: list[User] = field(default_factory=list)


def create_thread_row(
    creator: User,
    *,
    title,
    description=None,
    tags=None,
    max_members=None,
    requires_approval=True,
    avatar=None,
    post_id: int | None = None,
    member_ids=None,
    cap_per_week: bool = True,
    default_description: str = "",
) -> CreatedThread:
    """
    Validate and stage a Thread (+ creator row + initial members) in the
    current transaction. Does NOT commit - the caller commits, then calls
    notify_added_members().

    Raises ThreadValidationError for bad input.
    """
    title       = clean_title(title)
    description = clean_description(description, default_description)
    tags        = clean_tags(tags)
    max_members = coerce_max_members(max_members)
    avatar_url  = clean_avatar_url(avatar)
    ids         = [i for i in clean_id_list(member_ids) if i != creator.id]

    if not isinstance(requires_approval, bool):
        requires_approval = True

    if post_id is not None:
        post = Post.query.get(post_id)
        if not post:
            raise ThreadValidationError("Post not found", 404)
        if not post.thread_enabled:
            raise ThreadValidationError("This post does not allow thread creation", 403)
        if Thread.query.filter_by(post_id=post_id).first():
            raise ThreadValidationError("A thread already exists for this post", 409)
        if post.student_id != creator.id:
            raise ThreadValidationError("Only the post author can create its thread", 403)

    if cap_per_week:
        enforce_weekly_cap(creator.id)

    # Initial members must be approved, accepted connections of the creator.
    members = _connected_approved_users(creator.id, ids)
    if 1 + len(members) > max_members:
        raise ThreadValidationError(
            f"Cannot add {len(members)} members. Max capacity is {max_members} (including creator)"
        )

    profile = StudentProfile.query.filter_by(user_id=creator.id).first()
    thread = Thread(
        post_id=post_id,
        creator_id=creator.id,
        title=title,
        description=description,
        tags=tags,
        avatar=avatar_url,
        max_members=max_members,
        requires_approval=requires_approval,
        department=profile.department if profile else None,
        member_count=1 + len(members),
    )
    db.session.add(thread)
    db.session.flush()

    db.session.add(ThreadMember(thread_id=thread.id, student_id=creator.id, role="creator"))
    for user in members:
        db.session.add(ThreadMember(thread_id=thread.id, student_id=user.id, role="member"))

    # Thread-creation badges for the creator, evaluated after the caller commits.
    schedule_badge_check(creator.id)

    return CreatedThread(thread=thread, added_members=members)


def notify_added_members(creator: User, created: CreatedThread) -> None:
    """Send 'you were added' notifications. Call AFTER the commit (TH-20)."""
    if not created.added_members:
        return
    from services import notification_service
    try:
        for user in created.added_members:
            notification_service.notify(
                user_id=user.id,
                title=f"{creator.name} added you to a thread",
                body=f'Thread: "{created.thread.title}"',
                notification_type="thread_member_added",
                related_type="thread",
                related_id=created.thread.id,
                actor_id=creator.id,
            )
        db.session.commit()
    except Exception:  # noqa: BLE001 - notifications are best effort
        db.session.rollback()


def invalidate_department_stats() -> None:
    """Drop the cached department statistics (thread counts per department).

    The aggregate is cached for 30 minutes; creating, deleting, closing or
    reopening a thread changes it, so those paths clear it (TH-26). Best effort.
    """
    try:
        from services import cache_service
        cache_service.delete("sh:1:thread:dept_stats")
    except Exception:  # noqa: BLE001
        pass
