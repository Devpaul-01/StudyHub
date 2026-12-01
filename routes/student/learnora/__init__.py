"""
Learnora AI Chat System - PRODUCTION VERSION
Features: Account rotation, multiple providers, full frontend support

--------------------------------------------------------------------------
Document 1 §2.4 refactor note:
MultiProviderManager, StudyAssistant, _call_provider_sync, clean_ai_response,
generate_conversation_title, and the model priority lists live in
services/ai_provider_service.py — that module is the canonical home for
all of this, since posts.py, connections.py, study_sessions.py, and
threads.py all depend on it too (not just this file).

They are re-imported below and re-exported at the same names, so any
existing `from learnora import provider_manager` (or similar) elsewhere in
the codebase keeps working unchanged during the migration. Once every
caller is updated to `from services.ai_provider_service import ...`
directly, these re-exports can be deleted — see Document 5's rollout notes
on this pattern (same approach used for connection_service's blocking
functions).

Document 1 §2.4 (Phase 2 file split): FileHandler moved out to
routes/student/learnora/file_handler.py (genuinely learnora-specific,
upload-only). This file now owns: upload_user_files, and the learnora_bp
Flask routes — the routes-only file for this blueprint, matching the
target tree's `learnora/__init__.py  # routes only` entry.
--------------------------------------------------------------------------

PROVIDERS (in fallback order — highest free TPM first):
  1. Cerebras   (~60K TPM free)  — gpt-oss-120b (production) + dynamic discovery
  2. Groq       (~30K TPM free)  — llama-4-scout (vision!) + llama-3.3-70b + dynamic discovery
  3. Mistral    (500K TPM free*) — mistral-small-latest / mistral-medium-latest (provider aliases)
  4. OpenRouter (pay-per-use)    — meta-llama/llama-4-scout (vision!) + static model list

See services/ai_provider_service.py for the model-selection strategy and
env var docs — unchanged from before, just relocated.
"""

import os
import io
import json
import base64
import mimetypes
import threading
import time
import datetime
from concurrent.futures import ThreadPoolExecutor
import uuid
import logging

from werkzeug.utils import secure_filename
from werkzeug.datastructures import FileStorage

from flask import (
    request, render_template, jsonify, Response,
    stream_with_context, current_app, Blueprint, abort,
)

from extensions import db
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import load_only

from models import AIConversation, AIUsageQuota, Post, User
from errors import ValidationError
from routes.student.helpers import (
    token_required, role_required, success_response, error_response
)

# Document 1 §2.4: FileHandler moved to its own file within this package.
from routes.student.learnora.file_handler import (
    FileHandler, MAX_ATTACHMENT_BYTES, SUPPORTED_EXTENSIONS_TEXT,
)

# Learnora Chat Audit — Issue 10: same content-validation functions
# upload_post_attachment() (below in this file) already uses, reused
# here for chat attachments. Imported at module level for the chat()
# route's use; upload_post_attachment() keeps its own existing local
# import unchanged.
from services.upload_validation_service import (
    validate_and_normalize_image, validate_document_mime,
)

# ── Moved to services/ai_provider_service.py (Document 1 §2.4) ────────────
# Re-exported here at the same names for backward compatibility with any
# existing `from learnora import ...` callers elsewhere in the codebase.
from services.ai_provider_service import (
    provider_manager,
    MultiProviderManager,
    StudyAssistant,
    call_ai_response,
    _call_provider_sync,
    clean_ai_response,
    generate_conversation_title,
    PROVIDER_ORDER
)
# Phase 5b (Document 4 §1): AI_EXPENSIVE on the routes that call an AI
# provider (chat, new-conversation seeding/title-gen, reset-title) — these
# cost real money per call, per the ticket's explicit table entry for this
# file. Lighter, non-AI routes (list/get/delete/clear/title-PUT/upload/
# stats) get WRITE_HEAVY or BURST_OK instead.
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key

learnora_bp = Blueprint('learnora', __name__, url_prefix='/learnora')


# Setup logging
# NOTE: without a basicConfig call, the root logger defaults to WARNING level,
# which silently drops every logger.info(...) call below (you'd only ever see
# .warning()/.error() lines in the terminal). If your app's entrypoint (app.py)
# already calls logging.basicConfig(...) elsewhere, this is redundant but
# harmless (basicConfig is a no-op if handlers already exist).
logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
logger = logging.getLogger(__name__)

# Learnora Chat Audit — Issue 7: single source of truth for the default
# daily AI-message quota, so the "no quota row yet" fallback in
# get_stats() can't drift from the value actually used when a quota row
# is first created in chat() (previously two different hardcoded
# numbers — 10 and 50 — for what should be the same thing).
DEFAULT_DAILY_MESSAGE_LIMIT = 50

# Learnora Chat Audit — Issue 8: matches the frontend's own cap
# (learnora.events.js's addPendingFiles() rejects a 6th file
# client-side); enforced here too so a direct API call can't attach an
# unbounded number of files.
MAX_CHAT_ATTACHMENTS = 5

# Extracted file text kept with the user turn so later questions can still be
# answered from the file (LRN-12). Bounded: the JSON column grows with it.
CONTEXT_FILE_CHARS = 3000
CONTEXT_FILES_PER_TURN = 3

# "Continue in chat" seeds carry a post question + answer and routinely exceed
# the 2,000-char limit for typed messages (LRN-15).
MAX_SEED_CHARS = 8000
_SEED_HEAD_CHARS = 5500
_SEED_MARKER = "\n\n[… part of the earlier answer was shortened …]\n\n"

# Sent to the model (never stored) when the student resumes a truncated reply.
_CONTINUE_INSTRUCTION = (
    "Continue your previous reply exactly where it stopped. Do not repeat, restate or "
    "summarize anything you already wrote."
)


def upload_user_files(files, user_id):
    """
    Upload user files to Cloudinary and return metadata.
    Uses cloudinary_storage.upload_file directly to avoid the buggy
    upload_ai_file wrapper in storage.py.
    """
    from services.storage import cloudinary_storage, FilenameService

    uploaded_files = []

    logger.info(f"📤 Uploading {len(files)} files for user {user_id}")

    for file_key in files:
        file = files[file_key]

        if not file or not file.filename:
            continue

        safe_filename = secure_filename(file.filename)
        fname_lower = safe_filename.lower()

        # Category comes from FileHandler.detect_type, the same function the
        # route validated with (LRN-10), so storage and parsing agree.
        file_type = FileHandler().detect_type(fname_lower)
        resource_type = 'image' if file_type == 'image' else 'raw'

        # Generate a unique filename via FilenameService
        _, _, generated_filename = FilenameService.get_ai_temp_path(user_id, safe_filename)
        folder_path = f"ai-uploads/user_{user_id}"

        # Read size before upload
        file.seek(0, 2)
        file_size = file.tell()
        file.seek(0)

        # Upload to Cloudinary
        result = cloudinary_storage.upload_file(file, folder_path, generated_filename, resource_type)

        if result["success"]:
            mime_type = mimetypes.guess_type(safe_filename)[0] or 'application/octet-stream'
            uploaded_files.append({
                "filename": file.filename,
                "url": result["url"],
                "public_id": result.get("public_id"),
                "size": file_size,
                "mime_type": mime_type,
                "type": file_type
            })
            logger.info(f"✅ Uploaded {file.filename} to Cloudinary")
        else:
            logger.error(f"❌ Failed to upload {file.filename}: {result['error']}")

    return uploaded_files


# Seconds the request waits for attachment uploads before failing (LRN-11).
UPLOAD_WAIT_SECONDS = 30


def _resource_type_for(attachment_type):
    return "image" if attachment_type == "image" else "raw"


def _delete_uploaded_assets(attachments):
    """
    Best-effort removal of uploaded Cloudinary assets that nothing references
    any more (abandoned or undone turn). Never raises; one retry per asset.
    """
    from services.storage import cloudinary_storage

    for att in attachments or []:
        public_id = att.get("public_id") if isinstance(att, dict) else None
        if not public_id:
            continue
        for _attempt in range(2):
            try:
                if cloudinary_storage.delete_file(public_id, _resource_type_for(att.get("type"))).get("success"):
                    break
            except Exception:
                logger.warning(f"[LEARNORA] asset delete raised for {public_id}", exc_info=True)
        else:
            logger.warning(f"[LEARNORA] could not delete orphaned asset {public_id}")


class _UploadJob:
    """
    Uploads the snapshot of attachment files on a background thread so it can
    overlap with text extraction, while the request still gets an explicit
    outcome (LRN-11).

    Before, the route did ``join(timeout=30)`` and then ``.get("data", [])``:
    a slow or failed upload silently produced a message with NO attachment
    metadata while the thread kept uploading, leaving files referenced
    nowhere. Now a timeout or a partial failure is an error the student sees,
    and anything that did upload for an abandoned request is deleted.
    """

    def __init__(self, files, user_id):
        self.files = files
        self.user_id = user_id
        self.expected = sum(1 for f in files.values() if f and f.filename)
        self.result = None
        self._finished = False
        self._discarded = False
        self._lock = threading.Lock()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self):
        if self.expected:
            self._thread.start()

    def _run(self):
        try:
            result = upload_user_files(self.files, self.user_id)
        except Exception:
            logger.error("[LEARNORA] attachment upload thread failed", exc_info=True)
            result = None
        with self._lock:
            self.result = result
            self._finished = True
            discarded = self._discarded
        if discarded and result:
            _delete_uploaded_assets(result)

    def wait(self, timeout=UPLOAD_WAIT_SECONDS):
        """Returns (metadata_list, error_code); error_code is None on success."""
        if not self.expected:
            return [], None
        self._thread.join(timeout)
        with self._lock:
            if not self._finished:
                return None, "upload_timeout"
            if self.result is None or len(self.result) != self.expected:
                return None, "upload_failed"
            return self.result, None

    def discard(self):
        """The request is abandoned: delete whatever was (or will be) uploaded."""
        if not self.expected:
            return
        with self._lock:
            already_discarded = self._discarded
            self._discarded = True
            finished, result = self._finished, self.result
        if finished and result and not already_discarded:
            _delete_uploaded_assets(result)


_UPLOAD_ERRORS = {
    "upload_timeout": (504, "Uploading your attachment took too long. Please try again."),
    "upload_failed": (502, "We couldn't upload your attachment. Please try again."),
}


# LRN-06: stable, user-safe error vocabulary for the chat stream. Raw
# provider / exception text is logged server-side and never stored or sent.
_STREAM_ERROR_TEXT = {
    "provider_timeout": "The AI took too long to respond. Please try again.",
    "provider_busy": "The AI service is busy right now. Please try again shortly.",
    "provider_unavailable": "The AI service is temporarily unavailable. Please try again.",
    "provider_error": "Something went wrong generating a response. Please try again.",
    "internal_error": "Something went wrong on our end. Please try again.",
}

# Content the route used to persist as a fake assistant turn after a total
# failure. Existing rows may still contain it, so reads and prompt building
# filter it out.
_LEGACY_FAILURE_PLACEHOLDER = "[Error: No response]"

# Keys of a stored message that are safe to return to the student.
_PUBLIC_MESSAGE_KEYS = ("role", "content", "timestamp", "attachments", "is_complete", "is_continue")


def _sse_event(payload):
    return f"data: {json.dumps(payload)}\n\n"


def _parse_sse_chunk(chunk):
    """Return the decoded JSON object of an SSE ``data:`` chunk, else None."""
    if not isinstance(chunk, str) or not chunk.startswith("data: "):
        return None
    try:
        data = json.loads(chunk[6:])
    except (ValueError, TypeError):
        return None
    return data if isinstance(data, dict) else None


def _stream_error_code(data):
    if data.get("timeout"):
        return "provider_timeout"
    if data.get("rate_limit"):
        return "provider_busy"
    if data.get("http_error"):
        return "provider_unavailable"
    return "provider_error"


def _is_failure_placeholder(message):
    return (
        isinstance(message, dict)
        and message.get("role") == "assistant"
        and message.get("content") == _LEGACY_FAILURE_PLACEHOLDER
    )


def _public_message(message):
    """Whitelist a stored message for API output (no provider/model/error)."""
    return {k: message[k] for k in _PUBLIC_MESSAGE_KEYS if k in message}


# ===========================================================
# ERRORS AND ID VALIDATION (LRN-16)
# ===========================================================

# Primary keys are 32-bit INTEGER columns. Anything outside this range cannot
# exist, and passing it to the driver surfaces as a 500 with driver text.
MAX_DB_ID = 2**31 - 1


def _valid_db_id(value):
    return isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= MAX_DB_ID


def _parse_db_id(raw):
    """Parse a client-supplied id; returns an int in range or None."""
    try:
        value = int(str(raw).strip())
    except (TypeError, ValueError):
        return None
    return value if _valid_db_id(value) else None


def _clamp_int(value, low, high):
    """Clamp a query-string integer; ``None`` (missing/non-numeric) -> ``low``."""
    if value is None:
        return low
    return max(low, min(value, high))


def _server_error(status=500):
    """
    Generic body for unexpected failures. The exception itself was already
    logged (with traceback) by the handler; its text must never reach the
    client, since it can contain SQL, driver or internal host details.
    """
    try:
        db.session.rollback()
    except Exception:
        pass
    return jsonify({
        "status": "error",
        "code": "internal_error",
        "message": "Something went wrong. Please try again.",
    }), status


@learnora_bp.url_value_preprocessor
def _reject_out_of_range_ids(endpoint, values):
    """An id outside the column range cannot exist: 404 instead of a DB 500."""
    conversation_id = (values or {}).get("conversation_id")
    if conversation_id is not None and not _valid_db_id(conversation_id):
        abort(404)


# ===========================================================
# QUOTA (LRN-09) AND PER-CONVERSATION TURN LOCK (LRN-04)
# ===========================================================

# A reply is capped well below this (see the stream deadline), so a lock that
# is never released (worker killed mid-stream) expires on its own.
CHAT_TURN_LOCK_TTL_SECONDS = 150


# Title generation runs here instead of an unbounded daemon thread per request
# (LRN-25): a small fixed pool caps concurrency and is shut down with the process.
_BACKGROUND = ThreadPoolExecutor(max_workers=4, thread_name_prefix="learnora-bg")


def _apply_generated_title(app, conversation_id, expected_title, new_title):
    """
    Store an AI-generated title only if the title is still what it was when
    generation started (LRN-25). A rename made while the model was working
    must win; the old unconditional write overwrote it.

    Returns True if the title was written.
    """
    with app.app_context():
        updated = (
            AIConversation.query
            .filter_by(id=conversation_id, title=expected_title)
            .update({"title": new_title}, synchronize_session=False)
        )
        db.session.commit()
        return bool(updated)


def _iso_utc(value):
    """
    ISO-8601 with an explicit ``Z`` for a naive-UTC datetime (LRN-18).

    The columns are naive UTC; ``isoformat()`` alone gives a string with no
    zone, which browsers parse as *local* time (an hour off in Lagos).
    """
    if value is None:
        return None
    if value.tzinfo is not None:
        value = value.astimezone(datetime.timezone.utc).replace(tzinfo=None)
    return value.isoformat() + "Z"


def _utc_today():
    """Quota days are UTC days so every app instance agrees on the reset."""
    return datetime.datetime.utcnow().date()


def _ensure_quota_row(user_id, today):
    """
    Create the student's quota row if it does not exist, tolerating the
    first-message race (two requests inserting at once used to make the loser
    fail on the unique user_id constraint and surface as a 500).
    """
    exists = db.session.execute(
        db.select(AIUsageQuota.id).where(AIUsageQuota.user_id == user_id)
    ).first()
    if exists:
        return
    try:
        with db.session.begin_nested():
            db.session.add(AIUsageQuota(
                user_id=user_id,
                daily_messages_limit=DEFAULT_DAILY_MESSAGE_LIMIT,
                daily_messages_used=0,
                last_reset_date=today,
            ))
    except IntegrityError:
        pass  # someone else created it between our SELECT and INSERT


def _reset_stale_quota(user_id, today):
    """Atomic daily reset: only the first request of a new day matches."""
    db.session.execute(
        db.update(AIUsageQuota)
        .where(
            AIUsageQuota.user_id == user_id,
            db.or_(AIUsageQuota.last_reset_date.is_(None), AIUsageQuota.last_reset_date < today),
        )
        .values(daily_messages_used=0, last_reset_date=today)
    )


def _read_quota(user_id):
    row = db.session.execute(
        db.select(AIUsageQuota.daily_messages_used, AIUsageQuota.daily_messages_limit)
        .where(AIUsageQuota.user_id == user_id)
    ).one()
    return row.daily_messages_used, row.daily_messages_limit


def _log_chat_turn(**fields):
    """
    One structured line per chat request (LRN-28): greppable key=value JSON
    with the fields needed for failure-rate and latency dashboards
    (outcome by cause, time to first token, total time, failovers).
    """
    logger.info("learnora_chat %s", json.dumps(fields, default=str, sort_keys=True))


def _quota_snapshot(user_id):
    """
    Current daily quota in the shape the stats endpoint uses (LRN-26), so the
    client can update its "messages left" badge from the stream's final event
    instead of staying stale until a reload. Never raises: it is advisory.
    """
    try:
        used, limit = _read_quota(user_id)
    except Exception:
        db.session.rollback()
        return None
    return {"daily_used": used, "daily_limit": limit, "remaining": max(0, limit - used)}


def _try_charge_quota(user_id, today):
    """
    Reserve one message with a single conditional UPDATE. The check and the
    increment are one statement, so concurrent requests cannot both slip past
    the limit (the old read-check ... later += 1 could). Returns True when a
    message was reserved.
    """
    _reset_stale_quota(user_id, today)
    result = db.session.execute(
        db.update(AIUsageQuota)
        .where(
            AIUsageQuota.user_id == user_id,
            AIUsageQuota.last_reset_date == today,
            AIUsageQuota.daily_messages_used < AIUsageQuota.daily_messages_limit,
        )
        .values(
            daily_messages_used=AIUsageQuota.daily_messages_used + 1,
            last_message_time=datetime.datetime.utcnow(),
        )
    )
    return result.rowcount == 1


class _ChatTurnLock:
    """
    One in-flight reply per conversation across all app instances (LRN-04).

    Two tabs (or a double-click) used to run two generations over the same
    JSON message list, interleaving turns. The lock is a Redis SET NX with a
    TTL. It fails OPEN, like the rest of this codebase's Redis use: when
    Redis is unreachable the request proceeds, and the row lock taken when
    messages are appended still prevents lost updates.
    """

    def __init__(self, conversation_id):
        self.key = f"sh:1:learnora:turn:{conversation_id}" if conversation_id else None
        self.token = None
        self.handed_off = False  # True once the stream generator owns release

    def acquire(self):
        if not self.key:
            return True
        try:
            import extensions
            token = uuid.uuid4().hex
            if extensions.redis_client.set(self.key, token, nx=True, ex=CHAT_TURN_LOCK_TTL_SECONDS):
                self.token = token
                return True
            return False
        except Exception as e:
            logger.warning(f"[LEARNORA] turn lock unavailable, proceeding without it: {e}")
            return True

    def release(self):
        if not self.token:
            return
        try:
            import extensions
            current = extensions.redis_client.get(self.key)
            if isinstance(current, bytes):
                current = current.decode()
            if current == self.token:
                extensions.redis_client.delete(self.key)
        except Exception as e:
            logger.warning(f"[LEARNORA] turn lock release failed (it will expire): {e}")
        finally:
            self.token = None


def _extend_truncated_reply(conv, target_timestamp, raw_response, cleaned_response,
                            is_complete, stop_reason, input_tokens):
    """Append a continuation onto the truncated assistant message (LRN-14)."""
    msgs = conv.messages or []
    last = msgs[-1] if msgs else None
    if not (
        cleaned_response
        and last
        and last.get("role") == "assistant"
        and last.get("is_complete") is False
        and last.get("timestamp") == target_timestamp
    ):
        return  # nothing usable, or the conversation moved on: leave it resumable

    # clean_ai_response() strips edge whitespace, which would glue the new text
    # onto the old ("...word" + "next"); keep the model's own leading spacing.
    leading = raw_response[: len(raw_response) - len(raw_response.lstrip())]
    merged = dict(last)
    merged["content"] = last.get("content", "") + leading + cleaned_response
    merged["is_complete"] = is_complete
    if stop_reason:
        merged["stop_reason"] = stop_reason
    else:
        merged.pop("stop_reason", None)
    msgs[-1] = merged  # item assignment, so the MutableList flags the change

    conv.tokens_used += input_tokens + len(cleaned_response) // 4
    conv.is_last_message_complete = is_complete
    conv.last_incomplete_message = None if is_complete else merged["content"]


def _persist_assistant_turn(
    conversation_id,
    *,
    full_response,
    model,
    provider_name,
    is_complete,
    error_occurred,
    stop_reason,
    input_tokens,
    user_turn_timestamp=None,
    refund_quota_for=None,
    continue_target_timestamp=None,
):
    """
    Persist the outcome of a chat turn.

    Called from a ``finally`` in chat()'s streaming generator so it runs on
    every exit path: normal completion, provider failure, an unexpected
    exception, and a client disconnect (GeneratorExit). Opens its own short
    transaction and never raises, because it can run while the request is
    already being torn down.

    * Some text was produced: store it as the assistant turn (partial replies
      are flagged ``is_complete=False`` so Continue can resume them).
    * No text at all: store NO assistant turn (LRN-06) and, when this request
      appended the user turn, undo exactly that turn so the history never ends
      in an unanswered question or contains a fake reply. The daily quota
      charge taken when the request started is refunded (LRN-07):
      ``refund_quota_for=(user_id, charge_date)``. The refund is a single
      atomic UPDATE guarded by the charge date, so it can never touch a
      later day's counter or push the counter below zero.
    * ``continue_target_timestamp`` (LRN-14): this turn resumes a truncated
      assistant reply. The new text is appended to THAT message (no user turn
      and no second assistant turn exist), so the stored history matches what
      the student sees. With no usable text the truncated reply is left as it
      was, still resumable.
    """
    orphaned_attachments = []
    try:
        # FOR UPDATE: serialise with any other writer of this row so the
        # read-modify-write of the messages list below cannot lose an update
        # (LRN-04). A no-op on SQLite.
        conv = db.session.get(AIConversation, conversation_id, with_for_update=True)
        if conv is None:
            return

        cleaned_response = clean_ai_response(full_response) if full_response else ""

        if continue_target_timestamp is not None:
            _extend_truncated_reply(
                conv, continue_target_timestamp, full_response, cleaned_response,
                is_complete, stop_reason, input_tokens,
            )
            if error_occurred:
                conv.error_count += 1
            db.session.commit()
            return

        # If the student cleared the conversation while this reply was being
        # generated, the question it answers is gone; don't resurrect an
        # orphan answer (the charge is refunded below like any empty turn).
        turn_still_present = user_turn_timestamp is None or any(
            m.get("timestamp") == user_turn_timestamp for m in (conv.messages or [])
        )

        if cleaned_response and turn_still_present:
            assistant_msg = {
                "role": "assistant",
                "content": cleaned_response,
                "model": model,
                "provider": provider_name,
                "timestamp": datetime.datetime.utcnow().isoformat(),
                "is_complete": is_complete,
            }
            if stop_reason:
                assistant_msg["stop_reason"] = stop_reason

            conv.messages.append(assistant_msg)
            conv.total_messages += 1
            conv.tokens_used += input_tokens + len(cleaned_response) // 4
            conv.is_last_message_complete = is_complete
            conv.last_incomplete_message = None if is_complete else cleaned_response
        else:
            msgs = conv.messages
            if (
                user_turn_timestamp
                and msgs
                and msgs[-1].get("role") == "user"
                and msgs[-1].get("timestamp") == user_turn_timestamp
            ):
                popped = msgs.pop()
                orphaned_attachments = popped.get("attachments") or []
                conv.total_messages = max(0, conv.total_messages - 1)
            conv.is_last_message_complete = True
            conv.last_incomplete_message = None

            if refund_quota_for:
                refund_user_id, charge_date = refund_quota_for
                db.session.execute(
                    db.update(AIUsageQuota)
                    .where(
                        AIUsageQuota.user_id == refund_user_id,
                        AIUsageQuota.last_reset_date == charge_date,
                        AIUsageQuota.daily_messages_used > 0,
                    )
                    .values(daily_messages_used=AIUsageQuota.daily_messages_used - 1)
                )

        if error_occurred:
            conv.error_count += 1

        db.session.commit()
    except Exception:
        db.session.rollback()
        orphaned_attachments = []
        logger.error(
            f"❌ Error saving assistant response for conversation {conversation_id}",
            exc_info=True,
        )

    # The undone turn's uploads are referenced nowhere now (the retry will
    # upload again), so remove them. After the commit: this is a network call.
    if orphaned_attachments:
        _delete_uploaded_assets(orphaned_attachments)


# ===========================================================
# FLASK ROUTES
# ===========================================================


# -----------------------------------------------------------
# MAIN CHAT
# -----------------------------------------------------------

@learnora_bp.route("/", methods=["GET"])
@token_required
def learnora_page(current_user):
    return render_template('learnora/learnora.html')


@learnora_bp.route("/api/chat", methods=["POST"])
@limiter.limit(RateLimitTier.AI_EXPENSIVE, key_func=user_or_ip_key)
@token_required
def chat(current_user):
    """
    Chat endpoint. Takes the per-conversation turn lock (one in-flight reply
    per conversation, LRN-04) and delegates to _chat(); the lock is released
    here unless the streaming generator took ownership of it.
    """
    raw_id = _parse_db_id(request.form.get("conversation_id", ""))  # None -> _chat() answers 400

    lock = _ChatTurnLock(raw_id)
    if not lock.acquire():
        return jsonify({
            "status": "error",
            "code": "turn_in_progress",
            "message": "A reply is already being generated for this conversation. Please wait for it to finish.",
        }), 409

    try:
        response = _chat(current_user, lock)
    except BaseException:
        lock.release()
        raise
    if not lock.handed_off:
        lock.release()
    return response


def _chat(current_user, lock):
    """
    Main chat endpoint with multi-provider streaming support.

    Form fields:
        conversation_id (int, required): Target conversation
        message (str, required): User's message
        mode (str, optional): Response mode — fast_response | deep_think | programming | research | summarize | explain
        post_id (int, optional): Related post ID for context
        is_continue (str, optional): "true" if continuing an incomplete response
        files (multipart, optional): Attachments (images, docs, code)
    """
    upload_job = None
    uploads_committed = False

    try:
        # ── Resolve conversation ─────────────────────────────
        conversation_id = request.form.get("conversation_id")

        if not conversation_id:
            return jsonify({"status": "error", "message": "conversation_id is required"}), 400

        # Learnora Chat Audit — Issue 11: validate as an int before it
        # reaches a query, matching routes that take conversation_id from
        # the URL (Flask's <int:...> converter validates those
        # automatically). A non-numeric value here previously fell
        # through to the DB driver and surfaced as an unhandled 500.
        conversation_id = _parse_db_id(conversation_id)
        if conversation_id is None:
            return jsonify({"status": "error", "message": "conversation_id must be a valid integer"}), 400

        conversation = AIConversation.query.filter_by(
            id=conversation_id,
            user_id=current_user.id
        ).first()

        if not conversation:
            return jsonify({"status": "error", "message": "Conversation not found"}), 404

        if conversation.is_archived:
            return jsonify({"status": "error", "message": "This conversation has been archived"}), 410

        # ── Hard message cap ─────────────────────────────────
        if conversation.total_messages >= 500:
            return jsonify({"status": "error", "message": "Message limit reached (500 messages per conversation)"}), 429

        # ── Daily quota (fast pre-check; the real charge is atomic, below) ──
        today = _utc_today()
        _ensure_quota_row(current_user.id, today)
        _reset_stale_quota(current_user.id, today)
        db.session.commit()

        quota_used, quota_limit = _read_quota(current_user.id)
        if quota_used >= quota_limit:
            return jsonify({
                "status": "error",
                "code": "daily_limit_reached",
                "message": f"Daily limit reached ({quota_limit} messages). Try again tomorrow."
            }), 429

        # ── Parse request fields ─────────────────────────────
        # Learnora Chat Audit — Issue 12: same 2000-char cap already used
        # for initial_message in create_conversation() — this field
        # previously had no length limit at all.
        user_message = request.form.get("message", "").strip()[:2000]
        mode = request.form.get("mode", "fast_response")
        post_id = request.form.get("post_id")
        if post_id not in (None, ""):
            post_id = _parse_db_id(post_id)
            if post_id is None:
                return jsonify({"status": "error", "message": "post_id must be a valid integer"}), 400
        else:
            post_id = None
        is_continue = request.form.get("is_continue", "false").lower() == "true"

        # Learnora Chat Audit — Issue 13: last_incomplete_message was
        # previously written on every truncated response but never read
        # back anywhere — "Continue" just sent a bare "continue" user
        # turn. Captured here (off the conversation object already
        # fetched above, no extra query) and passed into build_messages()
        # below so the model gets an explicit continuation instruction
        # instead of having to infer intent from conversation history
        # alone. Only used when there's actually stored text to continue
        # from, so a stray is_continue=true with nothing to continue is
        # a harmless no-op.
        # LRN-14: continuing resumes the stored truncated reply. No user turn is
        # created and the instruction below is sent to the model but never
        # stored, so history stays [..., user question, assistant reply].
        continuation_text = None
        continue_target_timestamp = None
        if is_continue:
            stored = conversation.messages or []
            last_stored = stored[-1] if stored else None
            if not (
                last_stored
                and last_stored.get("role") == "assistant"
                and last_stored.get("is_complete") is False
                and conversation.last_incomplete_message
            ):
                return jsonify({
                    "status": "error",
                    "code": "nothing_to_continue",
                    "message": "There is no unfinished reply to continue.",
                }), 409
            continue_target_timestamp = last_stored.get("timestamp")
            user_message = _CONTINUE_INSTRUCTION

        # If no message text was sent, this may be a request to generate the
        # AI's first reply to a message that was already seeded when the
        # conversation was created (POST /api/conversation/new with
        # initial_message). In that case, reuse the last stored user turn
        # instead of requiring the student to retype it.
        seeded_reuse = False
        if not user_message:
            existing_messages = conversation.messages or []
            if existing_messages and existing_messages[-1].get("role") == "user":
                last_content = existing_messages[-1].get("content", "")
                if isinstance(last_content, list):
                    last_content = " ".join(
                        p.get("text", "") for p in last_content if isinstance(p, dict)
                    )
                user_message = (last_content or "").strip()
                seeded_reuse = bool(user_message)

        if not user_message:
            return jsonify({"status": "error", "message": "Message cannot be empty"}), 400

        logger.info(
            f"💬 Chat request: user={current_user.id}, conv={conversation_id}, "
            f"mode={mode}, is_continue={is_continue}"
        )

        # ── Start Cloudinary upload in background ────────────
        files = request.files

        # Learnora Chat Audit — Issue 8: the frontend caps attachments at
        # 5 (learnora.events.js's addPendingFiles), but nothing
        # server-side enforced that — a direct API call could attach an
        # unbounded number of files.
        if len(files) > MAX_CHAT_ATTACHMENTS:
            return jsonify({
                "status": "error",
                "message": f"Too many attachments ({len(files)}). Maximum is {MAX_CHAT_ATTACHMENTS} files per message."
            }), 400

        # Learnora Chat Audit — Issue 3: previously the background
        # Cloudinary-upload thread and the main-thread FileHandler both
        # read the SAME request.files FileStorage objects concurrently —
        # each doing its own seek()/read() with no locking, a real race
        # condition that could corrupt either consumer's read. Each
        # uploaded file's bytes are now read into memory exactly once,
        # up front on the main thread (request.files streams aren't
        # guaranteed usable outside this request context anyway once we
        # branch into a background thread), and each consumer below gets
        # its own independent FileStorage snapshot wrapping a fresh
        # BytesIO copy of those bytes — no shared mutable stream, no
        # cross-thread contention.
        #
        # Learnora Chat Audit — Issue 10: chat attachments were
        # previously trusted by filename extension alone, unlike
        # upload_post_attachment() (below in this same file), which
        # validates actual file content. Content — not just the claimed
        # extension — now gets the same treatment here: images are
        # re-encoded from decoded pixel data (rejects an
        # extension-spoofed non-image by construction, e.g. an SVG/JS
        # polyglot saved as .jpg), and documents are checked against
        # their real magic-number signature. Code files (.py/.js/...)
        # have no reliable magic number to check — same as text/plain in
        # upload_validation_service.py's own signature table — so they
        # remain extension-based, matching that module's own documented
        # limitation rather than inventing a check that doesn't exist.
        _CHAT_DOC_MIME_MAP = {
            "pdf":  "application/pdf",
            "doc":  "application/msword",
            "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "txt":  "text/plain",
            "csv":  "text/csv",
        }

        upload_snapshot = {}
        handler_snapshot = {}
        handler = FileHandler()
        for file_key in files:
            f = files[file_key]
            f.seek(0)
            fname_lower = (f.filename or "").lower()
            ftype = handler.detect_type(fname_lower)

            # LRN-10: only the supported types are accepted, and the size is
            # checked BEFORE anything is parsed, re-encoded or uploaded.
            if ftype == "unknown":
                return jsonify({
                    "status": "error",
                    "code": "unsupported_file_type",
                    "message": f"{f.filename}: this file type is not supported. "
                               f"Supported: {SUPPORTED_EXTENSIONS_TEXT}.",
                }), 400
            f.seek(0, 2)
            file_size = f.tell()
            f.seek(0)
            max_bytes = MAX_ATTACHMENT_BYTES[ftype]
            if file_size > max_bytes:
                return jsonify({
                    "status": "error",
                    "code": "file_too_large",
                    "message": f"{f.filename}: file is too large (max {max_bytes // 1000} KB for this file type).",
                }), 413

            if ftype == "image":
                try:
                    normalized = validate_and_normalize_image(f)
                except ValidationError as e:
                    return jsonify({"status": "error", "message": f"{f.filename}: {e}"}), 400
                raw_bytes = normalized.getvalue()
            elif ftype == "document":
                expected_mime = _CHAT_DOC_MIME_MAP.get(fname_lower.rsplit(".", 1)[-1])
                f.seek(0)
                raw_bytes = f.read()
                if expected_mime:
                    f.seek(0)
                    try:
                        validate_document_mime(f, {expected_mime})
                    except ValidationError as e:
                        return jsonify({"status": "error", "message": f"{f.filename}: {e}"}), 400
            else:
                f.seek(0)
                raw_bytes = f.read()

            upload_snapshot[file_key] = FileStorage(
                stream=io.BytesIO(raw_bytes),
                filename=f.filename,
                content_type=f.content_type,
            )
            handler_snapshot[file_key] = FileStorage(
                stream=io.BytesIO(raw_bytes),
                filename=f.filename,
                content_type=f.content_type,
            )

        upload_job = _UploadJob(upload_snapshot, current_user.id)
        upload_job.start()

        # ── Process files for AI context (local, no network) ─
        file_result = handler.process_files(handler_snapshot)
        logger.info(f"📊 File processing: {file_result['info']}")

        # ── Optional post context ────────────────────────────
        post_content = None
        if post_id:
            post = Post.query.get(post_id)
            if post:
                # Learnora Chat Audit — Issue 12: cap referenced post
                # content the same way file-attachment previews already
                # are (5000 chars) — this was previously included in
                # full with no limit, unlike every other piece of
                # content folded into the prompt.
                post_body = post.text_content or ""
                post_content = {
                    "title": post.title,
                    "content": post_body[:5000]
                }

        # ── Pick a working provider ──────────────────────────
        provider = provider_manager.get_working_provider(needs_vision=file_result["has_images"])

        if not provider:
            upload_job.discard()
            return jsonify({
                "status": "error",
                "code": "provider_unavailable",
                "message": "All AI providers are currently unavailable. Please try again later.",
                "stats": provider_manager.get_stats()
            }), 503

        # ── Build assistant + messages ────────────────────────
        # When reusing a seeded message, exclude it from history — it's the
        # question being asked right now, not prior context, so it should
        # only appear once in the built message list (not duplicated).
        if seeded_reuse:
            conversation_messages_copy = list(conversation.messages[:-1]) if conversation.messages else []
        else:
            conversation_messages_copy = list(conversation.messages) if conversation.messages else []
        # LRN-06: never replay the legacy failure placeholder to the model.
        conversation_messages_copy = [
            m for m in conversation_messages_copy if not _is_failure_placeholder(m)
        ]

        assistant = StudyAssistant(provider, conversation_messages_copy)
        assistant.select_model(file_result["has_images"])

        messages = assistant.build_messages(
            user_message,
            file_result["texts"],
            mode,
            post_content,
            continuation_text
        )

        # ── Join upload thread, then persist user message ─────
        uploaded_file_metadata, upload_error = upload_job.wait(UPLOAD_WAIT_SECONDS)
        if upload_error:
            upload_job.discard()
            status_code, upload_message = _UPLOAD_ERRORS[upload_error]
            return jsonify({"status": "error", "code": upload_error, "message": upload_message}), status_code

        # FOR UPDATE: append onto the latest committed message list, and keep any
        # other writer out until we commit (LRN-04). A no-op on SQLite.
        db.session.refresh(conversation, with_for_update=True)

        current_user_id = current_user.id

        # Timestamp of the user turn THIS request appended (None for a seeded
        # reuse, whose turn already existed). Lets a total failure undo exactly
        # that turn instead of leaving an unanswered question behind (LRN-06).
        user_turn_timestamp = None

        if seeded_reuse or continue_target_timestamp is not None:
            # Seeded: already stored at creation time. Continue: the reply being
            # resumed is already stored. Either way, just bump timing.
            conversation.last_message_at = datetime.datetime.utcnow()
        else:
            user_msg = {
                "role": "user",
                "content": user_message,
                "timestamp": datetime.datetime.utcnow().isoformat(),
                "attachments": uploaded_file_metadata,
                "is_continue": is_continue
            }
            context_files = _context_files(file_result["texts"])
            if context_files:
                user_msg["context_files"] = context_files
            conversation.messages.append(user_msg)
            conversation.total_messages += 1
            conversation.last_message_at = datetime.datetime.utcnow()
            user_turn_timestamp = user_msg["timestamp"]

        is_first_message = (conversation.total_messages == 1)

        # LRN-07: a message is charged up front (so concurrent requests can't
        # overshoot) but refunded when no reply text is produced. Continuing a
        # truncated answer is the same message, so it is not charged.
        quota_charged = not is_continue
        if quota_charged and not _try_charge_quota(current_user_id, today):
            # Lost the race for the last message of the day to a concurrent
            # request: undo the staged user turn and refuse.
            db.session.rollback()
            upload_job.discard()
            return jsonify({
                "status": "error",
                "code": "daily_limit_reached",
                "message": f"Daily limit reached ({quota_limit} messages). Try again tomorrow."
            }), 429

        # Read before the commit expires the row and the expunge detaches it.
        _expected_title = conversation.title
        db.session.commit()
        db.session.expunge(conversation)
        uploads_committed = True  # the stored user turn now references them

        # ── Generate title in background (first message only) ─
        # Skip if this was a seeded message — create_conversation() already
        # kicked off title generation for it, no need to do it twice.
        if is_first_message and not seeded_reuse:
            _app            = current_app._get_current_object()
            _conv_id        = int(conversation_id)
            _first_msg      = user_message
            _provider       = provider

            def _do_title():
                try:
                    title = generate_conversation_title(_first_msg, _provider)
                    if _apply_generated_title(_app, _conv_id, _expected_title, title):
                        logger.info(f"✅ Background title saved for conv {_conv_id}: '{title}'")
                except Exception as _e:
                    logger.warning(f"⚠️ Background title generation failed: {_e}")

            _BACKGROUND.submit(_do_title)

        # ── Streaming response with provider rotation ─────────
        def generate():
            nonlocal provider
            full_response = ""
            response_complete = True
            error_occurred = False
            stop_reason = None
            turn_started = time.monotonic()
            first_token_ms = None

            try:
                yield f"data: {json.dumps({'type': 'start', 'model': assistant.model, 'provider': provider['name']})}\n\n"

                # LRN-03: bounded provider failover. The previous loop re-entered
                # the same gateway up to 3 times right after cooling it down,
                # pinning a worker for up to 3 x the stream timeout. A retry now
                # happens only when a *different*, non-cooling provider exists
                # and nothing has been streamed to the client yet (a partial
                # reply cannot be spliced onto another provider's output).
                tried_providers = {provider['name']}

                while True:
                    failover_needed = False

                    for chunk in assistant.stream_response(messages, has_images=file_result["has_images"]):
                        data = _parse_sse_chunk(chunk)

                        if data is not None and 'error' in data and 'content' not in data:
                            # LRN-06: the raw provider/exception text goes to the
                            # server log only. The client gets a stable code and a
                            # fixed, user-safe message.
                            raw_error = str(data['error'])
                            stop_reason = _stream_error_code(data)
                            error_occurred = True
                            response_complete = False
                            logger.warning(f"⚠️ Provider stream error ({stop_reason}): {raw_error}")
                            yield _sse_event({
                                'error': _STREAM_ERROR_TEXT[stop_reason],
                                'code': stop_reason,
                            })
                            if data.get('rate_limit') or data.get('timeout') or data.get('http_error'):
                                failover_needed = True
                                provider_manager.mark_provider_failed(provider['name'], raw_error)
                                provider_manager.rotate()
                            break

                        yield chunk

                        if data is None:
                            continue
                        if 'content' in data:
                            if first_token_ms is None and data['content']:
                                first_token_ms = round((time.monotonic() - turn_started) * 1000)
                            full_response += data['content']
                        elif 'incomplete' in data:
                            response_complete = False
                        elif 'complete' in data:
                            response_complete = data['complete']
                        elif data.get('type') == 'model_retry':
                            # Model fallback already handled inside stream_response
                            pass

                    # stream_response() can also give up on a provider without an
                    # error chunk (model chain exhausted, KEY_FAULT, NON_RETRYABLE).
                    if (
                        not failover_needed
                        and getattr(assistant, '_provider_exhausted', False)
                        and not full_response
                    ):
                        failover_needed = True
                        error_occurred = True
                        response_complete = False
                        stop_reason = 'provider_unavailable'
                        logger.warning(f"⚠️ Provider {provider['name']} exhausted")
                        yield _sse_event({
                            'error': _STREAM_ERROR_TEXT[stop_reason],
                            'code': stop_reason,
                        })
                        provider_manager.mark_provider_failed(provider['name'], "provider exhausted")
                        provider_manager.rotate()

                    if not failover_needed or full_response:
                        break

                    next_provider = provider_manager.get_working_provider(
                        needs_vision=file_result["has_images"]
                    )
                    if not next_provider or next_provider['name'] in tried_providers:
                        # Nothing different to switch to (e.g. the single gateway
                        # is now cooling): stop instead of hammering it again.
                        break

                    logger.info(f"🔄 Switching provider to {next_provider['name']}...")
                    provider = next_provider
                    tried_providers.add(provider['name'])
                    assistant.provider = next_provider
                    assistant.select_model(file_result["has_images"])
                    assistant._provider_exhausted = False

                    yield f"data: {json.dumps({'type': 'provider_switch', 'new_provider': provider['name']})}\n\n"

                    error_occurred = False
                    stop_reason = None
                    response_complete = True

            except GeneratorExit:
                # LRN-02: the client went away (tab closed, network switch,
                # proxy timeout). Whatever was generated so far is still
                # persisted below, flagged incomplete, instead of being lost.
                response_complete = False
                stop_reason = 'client_disconnected'
                raise
            except Exception:
                logger.error('❌ Unexpected error while streaming chat reply', exc_info=True)
                response_complete = False
                error_occurred = True
                stop_reason = 'internal_error'
                yield _sse_event({
                    'error': _STREAM_ERROR_TEXT['internal_error'],
                    'code': 'internal_error',
                })
            finally:
                try:
                    _log_chat_turn(
                        user_id=current_user_id,
                        conversation_id=conversation_id,
                        provider=provider['name'],
                        model=assistant.model,
                        outcome=(stop_reason or 'error') if error_occurred else ('complete' if response_complete else 'incomplete'),
                        is_continue=bool(is_continue),
                        failovers=len(tried_providers) - 1 if 'tried_providers' in locals() else 0,
                        ttft_ms=first_token_ms,
                        total_ms=round((time.monotonic() - turn_started) * 1000),
                        response_chars=len(full_response),
                        quota_charged=bool(quota_charged),
                    )
                except Exception:  # logging must never break persistence
                    logger.debug("could not log chat turn", exc_info=True)
                try:
                    _persist_assistant_turn(
                        conversation_id,
                        full_response=full_response,
                        model=assistant.model,
                        provider_name=provider['name'],
                        is_complete=response_complete,
                        error_occurred=error_occurred,
                        stop_reason=stop_reason,
                        input_tokens=handler.total_tokens,
                        user_turn_timestamp=user_turn_timestamp,
                        refund_quota_for=(current_user_id, today) if quota_charged else None,
                        continue_target_timestamp=continue_target_timestamp,
                    )
                finally:
                    lock.release()

            done_payload = {
                'type': 'done',
                'tokens': handler.total_tokens,
                'complete': response_complete,
                'can_continue': not response_complete and not error_occurred,
                'provider': provider['name']
            }
            if error_occurred and stop_reason:
                done_payload['code'] = stop_reason
            quota_after = _quota_snapshot(current_user_id)
            if quota_after:
                done_payload['quota'] = quota_after
            yield f"data: {json.dumps(done_payload)}\n\n"

        lock.handed_off = True  # generate()'s finally releases it
        return Response(
            stream_with_context(generate()),
            mimetype='text/event-stream',
            headers={
                'Cache-Control': 'no-cache',
                'X-Accel-Buffering': 'no'
            }
        )

    except Exception as e:
        logger.error(f"❌ Chat error: {str(e)}", exc_info=True)
        if upload_job is not None and not uploads_committed:
            upload_job.discard()
        return _server_error()


# -----------------------------------------------------------
# CONVERSATION MANAGEMENT
# -----------------------------------------------------------

def _context_files(extracted):
    """
    Compact record of what the model saw in a turn's attachments (LRN-12).

    Text of documents/code is kept (bounded); images are recorded by name
    only, since pixels are not replayed. Never returned by the API (see
    ``_PUBLIC_MESSAGE_KEYS``).
    """
    kept = []
    for item in extracted or []:
        if len(kept) >= CONTEXT_FILES_PER_TURN and item.get("type") != "image":
            continue
        entry = {"filename": item.get("filename") or "file"}
        if item.get("type") != "image":
            entry["text"] = (item.get("content") or "")[:CONTEXT_FILE_CHARS]
        kept.append(entry)
    return kept


def _prepare_seed(text):
    """
    Bound a "continue in chat" seed explicitly instead of cutting it at an
    arbitrary character (LRN-15). Over the limit, keep the beginning and the
    END (where the student's own closing instruction lives) and mark the gap.

    Returns ``(seed, was_shortened)``.
    """
    text = (text or "").strip()
    if len(text) <= MAX_SEED_CHARS:
        return text, False
    tail = MAX_SEED_CHARS - _SEED_HEAD_CHARS - len(_SEED_MARKER)
    return text[:_SEED_HEAD_CHARS].rstrip() + _SEED_MARKER + text[-tail:].lstrip(), True


def _is_bare_new_chat():
    """True for "New chat" without a seed: it makes no AI call (LRN-21)."""
    data = request.get_json(silent=True)
    return not (isinstance(data, dict) and (data.get("initial_message") or "").strip())


@learnora_bp.route("/api/conversation/new", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
# The expensive-AI budget is only spent when a seed message will be titled by
# the model; an empty "New chat" click costs nothing and must not burn it.
@limiter.limit(RateLimitTier.AI_EXPENSIVE, key_func=user_or_ip_key, exempt_when=_is_bare_new_chat)
@token_required
def create_conversation(current_user):
    """
    Create a new AI conversation session.

    JSON body:
        initial_message (str, optional): The topic/question the student typed
            before the conversation existed. It is stored immediately as the
            conversation's first user message (so the AI has it as context
            right away) and used to seed a title (instant truncated fallback,
            upgraded to an AI-generated one in the background).

            No AI reply is generated yet at this point — this endpoint is a
            plain JSON response, not a stream. To actually get the AI's
            response to it, call POST /api/chat with this same
            conversation_id and an EMPTY "message" field; the endpoint will
            detect the unanswered seeded message and respond to it instead
            of requiring the text to be retyped.

    Returns:
        conversation_id to be used in subsequent /api/chat calls.
    """
    try:
        data = request.get_json(silent=True) or {}
        initial_message, seed_shortened = _prepare_seed(data.get("initial_message"))

        if not initial_message:
            # LRN-21: one empty conversation is enough. Clicking "New chat"
            # repeatedly hands back the one that is already waiting instead
            # of inserting a row per click.
            existing = (
                AIConversation.query
                .filter_by(user_id=current_user.id, is_archived=False, total_messages=0)
                .order_by(AIConversation.created_at.desc())
                .first()
            )
            if existing is not None:
                return jsonify({
                    "status": "success",
                    "data": {
                        "conversation_id": existing.id,
                        "title": existing.title,
                        "initial_message": None,
                        "seed_shortened": False,
                        "created_at": _iso_utc(existing.created_at),
                        "reused": True,
                    }
                }), 200

        conversation = AIConversation(
            user_id=current_user.id,
            messages=[],
            total_messages=0,
            tokens_used=0
        )
        db.session.add(conversation)
        db.session.commit()

        if initial_message:
            # Seed it as a real first message, exactly like /api/chat would
            # store it, minus attachments (none exist at creation time).
            seed_msg = {
                "role": "user",
                "content": initial_message,
                "timestamp": datetime.datetime.utcnow().isoformat(),
                "attachments": [],
                "is_continue": False
            }
            conversation.messages.append(seed_msg)
            conversation.total_messages = 1
            conversation.last_message_at = datetime.datetime.utcnow()

            # Instant, synchronous fallback title — so the UI has something
            # sensible immediately instead of "New Conversation".
            clean = ' '.join(initial_message.split())
            conversation.title = clean if len(clean) <= 60 else clean[:57] + '...'
            db.session.commit()

            # Upgrade to an AI-generated title in the background, same
            # pattern used for the first message in /api/chat.
            _app            = current_app._get_current_object()
            _conv_id        = conversation.id
            _msg            = initial_message
            _expected_title = conversation.title

            def _do_initial_title():
                try:
                    provider = provider_manager.get_working_provider(needs_vision=False)
                    title = generate_conversation_title(_msg, provider)
                    if _apply_generated_title(_app, _conv_id, _expected_title, title):
                        logger.info(f"✅ Initial title generated for conv {_conv_id}: '{title}'")
                except Exception as e:
                    logger.warning(f"⚠️ Initial title generation failed: {e}")

            _BACKGROUND.submit(_do_initial_title)

        return jsonify({
            "status": "success",
            "data": {
                "conversation_id": conversation.id,
                "title": conversation.title,
                "initial_message": initial_message or None,
                "seed_shortened": seed_shortened,
                "created_at": _iso_utc(conversation.created_at)
            }
        }), 201

    except Exception as e:
        logger.error(f"Error creating conversation: {str(e)}", exc_info=True)
        return _server_error()


@learnora_bp.route("/api/conversation/list", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_conversations(current_user):
    """
    Fetch the user's active (non-archived) conversation list.

    Query params:
        limit (int, optional): Max results, default 50, max 100
    """
    try:
        limit = _clamp_int(request.args.get("limit", 50, type=int), 1, 100)

        # LRN-05: the sidebar only needs metadata. load_only() keeps the
        # `messages` JSON blob (up to 500 turns per row) and the other wide
        # columns out of the SELECT; they were loaded for up to 50 rows and
        # then discarded on every page load.
        conversations = AIConversation.query.options(
            load_only(
                AIConversation.id,
                AIConversation.title,
                AIConversation.total_messages,
                AIConversation.tokens_used,
                AIConversation.is_last_message_complete,
                AIConversation.last_message_at,
                AIConversation.created_at,
            )
        ).filter_by(
            user_id=current_user.id,
            is_archived=False
        ).order_by(
            # NULLs sort FIRST under DESC on PostgreSQL (last on SQLite); fall back
            # to created_at so empty/cleared chats are ordered by when they were made.
            func.coalesce(AIConversation.last_message_at, AIConversation.created_at).desc(),
            AIConversation.id.desc(),
        ).limit(limit).all()

        conversation_data = [
            {
                "conversation_id": conv.id,
                "title": conv.title,
                "total_messages": conv.total_messages,
                "tokens_used": conv.tokens_used,
                "is_last_message_complete": conv.is_last_message_complete,
                "last_message_at": _iso_utc(conv.last_message_at or conv.created_at),
                "created_at": _iso_utc(conv.created_at)
            }
            for conv in conversations
        ]

        return jsonify({
            "status": "success",
            "data": conversation_data,
            "count": len(conversation_data)
        })

    except Exception as e:
        logger.error(f"Error loading conversations: {str(e)}", exc_info=True)
        return _server_error()


@learnora_bp.route("/api/conversations/<int:conversation_id>", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_conversation(current_user, conversation_id):
    """
    Fetch a conversation with paginated messages.

    Query params:
        page     (int, optional): Page number, default 1. Paginates from most recent.
        per_page (int, optional): Messages per page, default 20, max 100.
        before   (str, optional): ISO timestamp cursor; only messages strictly
                 older than it are paged (use the oldest timestamp already
                 loaded, with page=1, to load earlier history).
    """
    try:
        conversation = AIConversation.query.filter_by(
            id=conversation_id,
            user_id=current_user.id
        ).first()

        if not conversation:
            return jsonify({"status": "error", "message": "Conversation not found"}), 404

        # LRN-20: both were unbounded below (page=0 or per_page=-5 produced
        # nonsense slices) and page had no upper bound.
        page = _clamp_int(request.args.get("page", 1, type=int), 1, 100_000)
        per_page = _clamp_int(request.args.get("per_page", 20, type=int), 1, 100)

        all_messages = [
            _public_message(m) for m in (conversation.messages or [])
            if not _is_failure_placeholder(m)
        ]
        # `before` is a stable cursor for "load older messages": only turns
        # strictly older than this timestamp (the oldest one the client already
        # shows) are paged. Page numbers alone drift when new messages arrive
        # between requests, which would make the client skip older turns.
        before = (request.args.get("before") or "").strip()
        if before:
            all_messages = [m for m in all_messages if (m.get("timestamp") or "") < before]

        total_count = len(all_messages)

        end_idx = max(0, total_count - (page - 1) * per_page)
        start_idx = max(0, end_idx - per_page)
        paginated_messages = all_messages[start_idx:end_idx]

        return jsonify({
            "status": "success",
            "data": {
                "id": conversation.id,
                "title": conversation.title,
                "messages": paginated_messages,
                "pagination": {
                    "page": page,
                    "per_page": per_page,
                    "total_messages": total_count,
                    "has_more": start_idx > 0
                },
                "total_messages": conversation.total_messages,
                "tokens_used": conversation.tokens_used,
                "is_last_message_complete": conversation.is_last_message_complete,
                "last_message_at": _iso_utc(conversation.last_message_at),
                "created_at": _iso_utc(conversation.created_at)
            }
        })

    except Exception as e:
        logger.error(f"Error loading conversation: {str(e)}", exc_info=True)
        return _server_error()


@learnora_bp.route("/api/conversation/<int:conversation_id>", methods=["DELETE"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def delete_conversation(current_user, conversation_id):
    """
    Archive (soft-delete) a conversation.
    Archived conversations no longer appear in the list and cannot receive new messages.
    """
    try:
        conversation = AIConversation.query.filter_by(
            id=conversation_id,
            user_id=current_user.id
        ).first()

        if not conversation:
            return jsonify({"status": "error", "message": "Conversation not found"}), 404

        if conversation.is_archived:
            return jsonify({"status": "error", "message": "Conversation is already archived"}), 409

        conversation.is_archived = True
        db.session.commit()

        logger.info(f"🗂️ Conversation {conversation_id} archived by user {current_user.id}")

        return jsonify({
            "status": "success",
            "message": "Conversation archived successfully"
        })

    except Exception as e:
        logger.error(f"❌ Error archiving conversation {conversation_id}: {str(e)}", exc_info=True)
        return _server_error()


@learnora_bp.route("/api/conversation/<int:conversation_id>/clear", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def clear_conversation(current_user, conversation_id):
    """
    Clear all messages from a conversation while keeping the conversation record.
    """
    try:
        conversation = AIConversation.query.filter_by(
            id=conversation_id,
            user_id=current_user.id
        ).first()

        if not conversation:
            return jsonify({"status": "error", "message": "Conversation not found"}), 404

        conversation.messages = []
        conversation.total_messages = 0
        conversation.tokens_used = 0
        conversation.title = "New Conversation"
        conversation.last_message_at = None
        conversation.last_incomplete_message = None
        conversation.is_last_message_complete = True
        conversation.error_count = 0
        db.session.commit()

        logger.info(f"🧹 Conversation {conversation_id} cleared by user {current_user.id}")

        return jsonify({
            "status": "success",
            "message": "Conversation history cleared"
        })

    except Exception as e:
        logger.error(f"❌ Error clearing conversation {conversation_id}: {str(e)}", exc_info=True)
        return _server_error()


# -----------------------------------------------------------
# TITLE MANAGEMENT
# -----------------------------------------------------------

@learnora_bp.route("/api/conversation/<int:conversation_id>/title", methods=["PUT"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def update_conversation_title(current_user, conversation_id):
    """
    Manually override the conversation title.

    JSON body:
        title (str, required): New title, max 200 characters
    """
    try:
        data = request.get_json() or {}
        new_title = data.get("title", "").strip()

        if not new_title:
            return jsonify({"status": "error", "message": "title field is required"}), 400

        if len(new_title) > 200:
            return jsonify({"status": "error", "message": "Title too long (max 200 characters)"}), 400

        conversation = AIConversation.query.filter_by(
            id=conversation_id,
            user_id=current_user.id
        ).first()

        if not conversation:
            return jsonify({"status": "error", "message": "Conversation not found"}), 404

        conversation.title = new_title
        db.session.commit()

        return jsonify({
            "status": "success",
            "data": {
                "conversation_id": conversation_id,
                "title": new_title
            }
        })

    except Exception as e:
        logger.error(f"❌ Error updating title for conversation {conversation_id}: {str(e)}", exc_info=True)
        return _server_error()


@learnora_bp.route("/api/chat/reset-title", methods=["POST"])
@limiter.limit(RateLimitTier.AI_EXPENSIVE, key_func=user_or_ip_key)
@token_required
def reset_conversation_title(current_user):
    """
    Regenerate the AI-generated title for a conversation.
    Finds the first user message and re-runs the title generation prompt.

    JSON body:
        conversation_id (int, required): Target conversation
    """
    try:
        data = request.get_json(silent=True) or {}
        conversation_id = data.get("conversation_id")

        if not conversation_id:
            return jsonify({"status": "error", "message": "conversation_id is required"}), 400

        # Learnora Chat Audit — Issue 11: same fix as chat() — validate
        # as an int before it reaches a query instead of letting a
        # malformed value fall through to an unhandled DB-level error.
        conversation_id = _parse_db_id(conversation_id)
        if conversation_id is None:
            return jsonify({"status": "error", "message": "conversation_id must be a valid integer"}), 400

        conversation = AIConversation.query.filter_by(
            id=conversation_id,
            user_id=current_user.id
        ).first()

        if not conversation:
            return jsonify({"status": "error", "message": "Conversation not found"}), 404

        if not conversation.messages:
            return jsonify({"status": "error", "message": "Conversation has no messages to generate a title from"}), 400

        first_user_message = next(
            (msg.get("content", "") for msg in conversation.messages if msg.get("role") == "user"),
            None
        )

        if not first_user_message:
            return jsonify({"status": "error", "message": "No user messages found in conversation"}), 400

        provider = provider_manager.get_working_provider(needs_vision=False)

        new_title = generate_conversation_title(first_user_message, provider)

        conversation.title = new_title
        db.session.commit()

        logger.info(f"🔄 Title reset for conversation {conversation_id}: '{new_title}'")

        return jsonify({
            "status": "success",
            "data": {
                "conversation_id": conversation_id,
                "title": new_title
            }
        })

    except Exception as e:
        logger.error(f"❌ Error resetting title: {str(e)}", exc_info=True)
        return _server_error()


# -----------------------------------------------------------
# FILE UPLOADS
# -----------------------------------------------------------

@learnora_bp.route("/api/upload/attachment", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def upload_post_attachment(current_user):
    """
    Upload a post attachment (image or document) to Cloudinary.
    Intended for use before creating a post — returns the URL to embed.

    Form fields:
        file (multipart, required): The file to upload

    Allowed types:
        Images   — jpg, jpeg, png, webp, gif  (max 10MB)
        Documents — pdf, doc, docx, txt, csv  (max 10MB)

    Returns:
        url, public_id, filename, size, mime_type, file_category
    """
    try:
        from services.storage import cloudinary_storage, FilenameService

        if 'file' not in request.files:
            return jsonify({"status": "error", "message": "No file provided"}), 400

        file = request.files['file']

        if not file or not file.filename:
            return jsonify({"status": "error", "message": "File has no name"}), 400

        safe_filename = secure_filename(file.filename)
        fname_lower = safe_filename.lower()

        ALLOWED = {
            'image':    ('.jpg', '.jpeg', '.png', '.webp', '.gif'),
            'document': ('.pdf', '.doc', '.docx', '.txt', '.csv'),
        }

        file_category = None
        resource_type = None
        for category, exts in ALLOWED.items():
            if any(fname_lower.endswith(ext) for ext in exts):
                file_category = category
                resource_type = 'image' if category == 'image' else 'raw'
                break

        if not file_category:
            allowed_list = ", ".join(ext for exts in ALLOWED.values() for ext in exts)
            return jsonify({
                "status": "error",
                "message": f"Unsupported file type. Allowed: {allowed_list}"
            }), 415

        file.seek(0, 2)
        file_size = file.tell()
        file.seek(0)

        MAX_SIZE = 10 * 1024 * 1024
        if file_size > MAX_SIZE:
            return jsonify({
                "status": "error",
                "message": f"File too large ({file_size // 1024}KB). Maximum is 10MB."
            }), 413

        if file_size == 0:
            return jsonify({"status": "error", "message": "File is empty"}), 400

        # Document 3 §3: the extension check above (ALLOWED dict) is cheap
        # early rejection only. Images get re-encoded from decoded pixel
        # data (structurally rules out SVG/polyglot content mislabeled
        # with an image extension); documents get their real magic-number
        # signature checked against the extension they claim.
        from services.upload_validation_service import (
            validate_and_normalize_image, validate_document_mime,
        )
        upload_target = file
        if file_category == "image":
            try:
                upload_target = validate_and_normalize_image(file)
            except ValidationError as e:
                return jsonify({"status": "error", "message": str(e)}), 400
        elif file_category == "document":
            doc_mime_map = {
                "pdf":  "application/pdf",
                "doc":  "application/msword",
                "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "txt":  "text/plain",
                "csv":  "text/csv",
            }
            expected_mime = doc_mime_map.get(fname_lower.rsplit(".", 1)[-1])
            if expected_mime:
                try:
                    validate_document_mime(file, {expected_mime})
                except ValidationError as e:
                    return jsonify({"status": "error", "message": str(e)}), 400

        folder, generated_filename = FilenameService.get_post_file_path(
            current_user.id,
            safe_filename,
            file_category
        )

        result = cloudinary_storage.upload_file(upload_target, folder, generated_filename, resource_type)

        if not result["success"]:
            logger.error(f"❌ Cloudinary upload failed for user {current_user.id}: {result['error']}")
            return jsonify({
                "status": "error",
                "message": f"Upload failed: {result['error']}"
            }), 502

        mime_type = mimetypes.guess_type(safe_filename)[0] or "application/octet-stream"

        logger.info(
            f"✅ Attachment uploaded by user {current_user.id}: "
            f"{safe_filename} → {result['url']}"
        )

        return jsonify({
            "status": "success",
            "data": {
                "url": result["url"],
                "public_id": result.get("public_id"),
                "filename": file.filename,
                "size": file_size,
                "mime_type": mime_type,
                "file_category": file_category
            }
        }), 201

    except Exception as e:
        logger.error(f"❌ Attachment upload error: {str(e)}", exc_info=True)
        return _server_error()


# -----------------------------------------------------------
# STATS & DIAGNOSTICS
# -----------------------------------------------------------

@learnora_bp.route("/api/stats", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@role_required("student", "admin", "system")
def get_stats(current_user):
    """
    Fetch provider stats and the current user's daily quota usage.
    """
    try:
        quota = AIUsageQuota.query.filter_by(user_id=current_user.id).first()

        # Learnora Chat Audit — Issue 7: use the same shared constant as
        # chat()'s quota-creation fallback, instead of a second,
        # disagreeing hardcoded number (was 10 here vs. 50 there).
        daily_limit = quota.daily_messages_limit if quota else DEFAULT_DAILY_MESSAGE_LIMIT
        daily_used = quota.daily_messages_used if quota else 0

        # Learnora Chat Audit — Issue 9: provider_manager.get_stats()
        # returns real provider names, per-key cooldown/blacklist
        # status, model lists, and Redis-vs-memory state — meaningful
        # internal operational detail that was previously returned to
        # any authenticated student. Regular users only ever needed
        # their own quota (confirmed: the frontend never reads
        # provider_stats). Admin/system accounts still get the full
        # diagnostic payload for actual operational use.
        response_data = {
            "user_quota": {
                "daily_used": daily_used,
                "daily_limit": daily_limit,
                "remaining": max(0, daily_limit - daily_used),
                "reset_date": quota.last_reset_date.isoformat() if quota and quota.last_reset_date else None
            }
        }

        if current_user.role in ("admin", "system"):
            response_data["provider_stats"] = provider_manager.get_stats()

        return jsonify({
            "status": "success",
            "data": response_data
        })
    except Exception as e:
        logger.error(f"Error getting stats: {str(e)}", exc_info=True)
        return _server_error()

