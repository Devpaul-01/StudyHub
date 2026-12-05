"""
StudyHub - Threads: AI meeting notes

Split from threads.py per Document 1 (Architecture Refactor) §2.2 as part
of Phase 2 (God-file splitting). This is a pure move — function bodies,
decorators, routes, and logic are unchanged from the original threads.py.
See routes/student/threads/__init__.py for the sub-blueprint aggregation
that re-exposes all routes under the same paths as before.
"""

from flask import Blueprint, request, jsonify, current_app, render_template
from sqlalchemy import or_, and_, func, desc, case
import datetime
import mimetypes
import secrets
import json as _json

from services.storage import cloudinary_storage, supabase_storage, FilenameService
import bleach

from models import (
    User, StudentProfile, Thread, ThreadMember, ThreadJoinRequest,
    ThreadMessage, ThreadMessageReaction, ThreadMessageAttachment,
    Post, Notification, Connection,
    Mention, OnboardingDetails,
    ThreadMeetingNote,
)
from extensions import db
from routes.student.helpers import (
    token_required, success_response, error_response
)

from services.ai_provider_service import call_ai_response
from services.thread_authorization import is_moderator_or_creator, require_moderator_or_creator
# Phase 5b (Document 4 §1): AI_EXPENSIVE — meeting-notes generation is a
# real AI-provider call, exactly the kind of per-call-cost endpoint this
# tier exists for. GET (fetch existing notes) -> BURST_OK, a cheap DB read
# but still worth a light guard since it's per-thread and easy to loop.
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key

import sys
import os
import re as _re
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

threads_ai_bp = Blueprint("threads_ai", __name__)

_MAX_LINE_CHARS      = 600       # per message in the prompt
_MAX_PROMPT_CHARS    = 24_000    # whole conversation (~6k tokens)
_NOTES_COOLDOWN_SEC  = 60
_MAX_NOTES_PER_THREAD = 20
_NOTE_LIST_KEYS      = ("topics_discussed", "decisions_made", "action_items", "open_questions")


def _claim_generation_slot(thread_id: int) -> bool:
    """Redis SET NX EX: True when this request may generate (fails open without Redis)."""
    try:
        from extensions import redis_client
        return bool(redis_client.set(
            f"sh:1:thread:notes:cd:{thread_id}", "1", nx=True, ex=_NOTES_COOLDOWN_SEC
        ))
    except Exception:  # noqa: BLE001 - never block on the throttle itself
        return True


def _normalize_notes(raw) -> dict:
    """Model output is untrusted: always return the documented shape, bounded."""
    if not isinstance(raw, dict):
        raise ValueError("notes must be a JSON object")
    notes = {}
    for key in _NOTE_LIST_KEYS:
        items = raw.get(key)
        notes[key] = [str(i)[:500] for i in items[:20]] if isinstance(items, list) else []
    summary = raw.get("summary")
    notes["summary"] = str(summary)[:2000] if isinstance(summary, (str, int, float)) else ""
    return notes


def _trim_old_notes(thread_id: int) -> None:
    """Keep only the newest _MAX_NOTES_PER_THREAD notes per thread."""
    try:
        keep = [r[0] for r in db.session.query(ThreadMeetingNote.id)
                .filter_by(thread_id=thread_id)
                .order_by(ThreadMeetingNote.created_at.desc(), ThreadMeetingNote.id.desc())
                .limit(_MAX_NOTES_PER_THREAD).all()]
        if len(keep) == _MAX_NOTES_PER_THREAD:
            ThreadMeetingNote.query.filter(
                ThreadMeetingNote.thread_id == thread_id,
                ~ThreadMeetingNote.id.in_(keep),
            ).delete(synchronize_session=False)
            db.session.commit()
    except Exception:  # noqa: BLE001
        db.session.rollback()


@threads_ai_bp.route("/threads/<int:thread_id>/meeting-notes", methods=["POST"])
@limiter.limit(RateLimitTier.AI_EXPENSIVE, key_func=user_or_ip_key)
@token_required
def generate_meeting_notes(current_user, thread_id):
    membership = ThreadMember.query.filter_by(thread_id=thread_id, student_id=current_user.id).first()
    if not membership:
        return error_response("Not a member", 403)

    thread = Thread.query.get(thread_id)
    if not thread:
        return error_response("Thread not found", 404)

    data = request.get_json(silent=True) or {}
    try:
        message_range = min(max(int(data.get("message_range", 50)), 10), 500)
    except (TypeError, ValueError):
        return error_response("message_range must be a number", 400)

    messages = (ThreadMessage.query
                .filter_by(thread_id=thread_id, is_deleted=False)
                .order_by(ThreadMessage.sent_at.desc())
                .limit(message_range)
                .all())
    messages.reverse()

    if len(messages) < 3:
        return error_response("Not enough messages to summarize (minimum 3)")

    # TH-17: one batched sender lookup (was one query per message) and a hard
    # prompt budget so 500 long messages cannot produce a multi-megabyte prompt.
    sender_ids = {m.sender_id for m in messages if not m.is_ai_response}
    names = {u.id: u.name for u in User.query.filter(User.id.in_(sender_ids)).all()} if sender_ids else {}
    lines = []
    for m in messages:
        name = "Learnora" if m.is_ai_response else names.get(m.sender_id, "Unknown")
        lines.append(f"[{name}]: {(m.text_content or '')[:_MAX_LINE_CHARS]}")
    while sum(len(l) + 1 for l in lines) > _MAX_PROMPT_CHARS and len(lines) > 3:
        lines.pop(0)                                   # drop the OLDEST lines first
    conversation = "\n".join(lines)

    # One generation per thread per minute: the AI call is the expensive part.
    if not _claim_generation_slot(thread_id):
        return error_response("Meeting notes were just generated for this thread - please wait a minute", 429)

    thread_title = thread.title
    # Release the DB connection before the (slow) AI call.
    db.session.commit()

    system = """You are a meeting notes assistant. Return ONLY a JSON object with these keys:
{"topics_discussed":[],"decisions_made":[],"action_items":[],"open_questions":[],"summary":""}
No markdown, no explanation."""

    user_prompt = f'Thread: "{thread_title}"\nLast {len(lines)} messages:\n\n{conversation}'

    try:
        # Document 1 §2.4: call_ai_response() handles provider selection,
        # retry, and rotation internally — replaces the single-attempt
        # _call_provider_sync() call this used to make directly, so a
        # transient provider failure no longer fails meeting-notes
        # generation outright.
        ai_response, diagnostics = call_ai_response(
            [{"role": "system", "content": system}, {"role": "user", "content": user_prompt}],
            needs_vision=False,
            call_type="meeting_notes",
        )
        if not ai_response:
            current_app.logger.error(f"Meeting notes AI error: {diagnostics}")
            return error_response("AI service unavailable", 503)

        # Document 1 §5 fix: the original .lstrip("```json").lstrip("```")
        # strips arbitrary leading/trailing characters from the given sets
        # (character-strip, not substring-strip) — wrong semantics for
        # removing a code fence. Replaced with a regex that removes the
        # fence as a literal substring.
        clean = _re.sub(r"^```(?:json)?\s*|\s*```$", "", ai_response.strip())
        notes = _normalize_notes(_json.loads(clean))
    except Exception as e:
        current_app.logger.error(f"Meeting notes AI error: {e!r}")
        return error_response("Failed to generate meeting notes")

    note = ThreadMeetingNote(
        thread_id=thread_id,
        created_by=current_user.id,
        message_range=message_range,
        message_count=len(messages),
        notes_json=notes
    )
    db.session.add(note)
    db.session.commit()
    _trim_old_notes(thread_id)

    return jsonify({
        "status": "success",
        "data": {
            "notes": notes,
            "message_count": len(messages),
            "note_id": note.id,
            "generated_at": note.created_at.isoformat()
        }
    })


@threads_ai_bp.route("/threads/<int:thread_id>/meeting-notes", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_meeting_notes(current_user, thread_id):
    membership = ThreadMember.query.filter_by(thread_id=thread_id, student_id=current_user.id).first()
    if not membership:
        return error_response("Not a member", 403)

    limit = request.args.get("limit", 5, type=int)
    limit = 5 if (limit is None or limit < 1) else min(limit, 20)
    notes = (ThreadMeetingNote.query
             .filter_by(thread_id=thread_id)
             .order_by(ThreadMeetingNote.created_at.desc())
             .limit(limit)
             .all())

    return jsonify({
        "status": "success",
        "data": {
            "notes": [
                {
                    "id": n.id,
                    "notes_json": n.notes_json,
                    "message_count": n.message_count,
                    "message_range": n.message_range,
                    "created_at": n.created_at.isoformat()
                }
                for n in notes
            ]
        }
    })

