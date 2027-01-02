"""
StudyHub - Enhanced Messaging System
WhatsApp/Messenger-level features with polling support

Features:
- Connection-based messaging (must be connected to message)
- Rich messages (text, files, code snippets, reactions)
- Read receipts and typing indicators
- Reply to specific messages
- Message actions (delete, forward, star)
- Conversation management (archive, mute, pin)
- Search and export

Organizational standard (Document 1 §4, applied in Phase 3): module
docstring + section banners, pure/no-DB helpers first, then routes.
N+1 fixes (Document 4 §4) applied to get_shared_media (DM thread has
only two possible senders — pre-load both instead of a per-message
User.query.get()) and search_messages (results can span many different
partners — batch-load the full set in one query instead of one lookup
per result row). get_conversations already batch-preloads partners/
blocked-status/reactions in one pass (see its own inline comments) and
was not touched further this phase.
"""

from __future__ import annotations

from flask import Blueprint, request, jsonify, current_app
from sqlalchemy import or_, and_, func, desc, case, select, cast, String
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
from werkzeug.utils import secure_filename
import cloudinary.uploader
import uuid
import datetime
import re
import os

from models import (
    User, Message, Connection, Notification, ThreadMember,
    MessageReaction, MessageReport, MessageUpload
    
)
from extensions import db
from errors import ValidationError
from routes.student.helpers import (
    token_required, success_response, error_response,
    save_file, ALLOWED_IMAGE_EXT, ALLOWED_DOCUMENT_EXT,
    get_reaction_emoji, get_reaction_summary,
    is_user_blocked, block_connection, unblock_connection,
)

# Document 2 §3.4/§4: can_message() moved to services/connection_service.py
# — it's a pure connection-status predicate with no HTTP dependency,
# conceptually about connections rather than messages, same reasoning as
# is_user_blocked/block_connection/unblock_connection above (which already
# arrive via the routes.student.helpers shim). Imported here at the same
# name so every existing call site in this file keeps working unchanged.
from services.connection_service import can_message
# Plan §4.7/§5.4/§17.6: unread-message-count Redis counter, decremented at
# every mark-read site below using the exact row count each route's own
# bulk update already returns (or a flat -1 for the single-message route).
from services import direct_message_service as dms
from services import presence_service
# Phase 5b (Document 4 §1): WRITE_HEAVY-tier limiting on message send/delete/
# block actions, BURST_OK for lightweight read-receipt-style actions.
from routes.student.upload_limit import upload_limit
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key, ip_key
from services.moderation_service import message_snapshot

from services.message_serializer import (
    build_reactions_map,
    serialize_message,
    utc_iso,
)

messages_bp = Blueprint("student_messages", __name__)


# ============================================================================
# HELPER FUNCTIONS
# ============================================================================
_utc_iso = utc_iso  # kept as an alias; see services.message_serializer


def get_conversation_partner(conversation: dict, current_user_id: int):
    """Get the other user in a conversation"""
    if conversation.get("user1_id") == current_user_id:
        return User.query.get(conversation.get("user2_id"))
    return User.query.get(conversation.get("user1_id"))


def create_conversation_key(user1_id: int, user2_id: int) -> str:
    sorted_ids = sorted([user1_id, user2_id])
    return f"{sorted_ids[0]}-{sorted_ids[1]}"


def _visible_to_me(msg, current_user_id: int) -> bool:
    """Return True if the message should be visible to the given user."""
    if msg.is_deleted:
        return False
    if msg.sender_id == current_user_id and msg.deleted_by_sender:
        return False
    if msg.receiver_id == current_user_id and msg.deleted_by_receiver:
        return False
    return True

MAX_UPLOAD_BYTES = 50 * 1024 * 1024

# extension -> attachment type. 'webm' is video: it used to be listed under
# audio too, which was unreachable.
_UPLOAD_EXTENSION_TYPES = {
    **{e: 'image' for e in ('jpg', 'jpeg', 'png', 'gif', 'webp')},
    **{e: 'video' for e in ('mp4', 'mov', 'avi', 'webm')},
    **{e: 'audio' for e in ('mp3', 'wav', 'ogg', 'm4a')},
    **{e: 'document' for e in ('pdf', 'doc', 'docx', 'txt', 'ppt', 'pptx')},
    **{e: 'file' for e in ('xls', 'xlsx', 'csv')},
}


@messages_bp.route("/messages/resources/upload", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
@upload_limit(MAX_UPLOAD_BYTES)
def upload_message_resource(current_user):
    """
    Upload a resource to Cloudinary
    
    Request: multipart/form-data with 'file' field
    Response: {id, url, type, filename, size, cloudinary_public_id}
    """
    try:
        # Reject oversized bodies before reading them (the check below needs
        # the file object, i.e. after the whole body has been received).
        if request.content_length and request.content_length > MAX_UPLOAD_BYTES + 1024 * 1024:
            return error_response("File too large (max 50MB)", 413)

        # Only people who can message someone have a reason to upload.
        has_connection = db.session.query(Connection.id).filter(
            or_(Connection.requester_id == current_user.id,
                Connection.receiver_id == current_user.id),
            Connection.status == "accepted",
        ).first()
        if not has_connection:
            return error_response("Connect with someone before sharing files", 403)

        if 'file' not in request.files:
            return error_response("No file provided", 400)

        file = request.files['file']

        if file.filename == '':
            return error_response("No file selected", 400)

        # Validate file size (50MB max)
        file.seek(0, os.SEEK_END)
        file_size = file.tell()
        file.seek(0)

        if file_size > MAX_UPLOAD_BYTES:
            return error_response("File too large (max 50MB)", 413)

        # Determine resource type from an extension allowlist: anything not
        # listed (html, svg, js, exe, ...) is refused instead of being stored
        # as a generic "file" that other users can open.
        filename = secure_filename(file.filename)
        file_ext = filename.rsplit('.', 1)[1].lower() if '.' in filename else ''

        resource_type = _UPLOAD_EXTENSION_TYPES.get(file_ext)
        if resource_type is None:
            return error_response("Unsupported file type", 400)

        # Document 3 §3: extension check above is cheap early rejection
        # only. Images get re-encoded from decoded pixel data (structurally
        # rules out SVG/polyglot content mislabeled as .jpg); documents get
        # their real magic-number signature checked against what the
        # extension claims, rather than trusting the extension alone.
        from services.upload_validation_service import (
            validate_and_normalize_image, validate_document_mime,
        )
        upload_target = file
        if resource_type == 'image':
            try:
                upload_target = validate_and_normalize_image(file)
            except ValidationError as e:
                return error_response(str(e), 400)
        elif resource_type == 'document':
            doc_mime_map = {
                'pdf':  'application/pdf',
                'doc':  'application/msword',
                'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                'ppt':  'application/msword',
                'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                'txt':  'text/plain',
            }
            expected_mime = doc_mime_map.get(file_ext)
            if expected_mime:
                try:
                    validate_document_mime(file, {expected_mime})
                except ValidationError as e:
                    return error_response(str(e), 400)

        # Upload to Cloudinary
        upload_result = cloudinary.uploader.upload(
            upload_target,
            folder=f"messages/{current_user.id}",
            resource_type='auto'
        )
        
        resource_id = f"res_{uuid.uuid4().hex[:12]}"
        record = MessageUpload(
            user_id=current_user.id,
            resource_id=resource_id,
            public_id=upload_result['public_id'],
            resource_type=resource_type,
            url=upload_result['secure_url'],
            filename=filename[:255],
            size=file_size,
        )
        try:
            db.session.add(record)
            db.session.commit()
        except Exception:
            # Don't leave an untracked file in storage.
            db.session.rollback()
            dms.purge_attachments([{"cloudinary_public_id": upload_result['public_id'],
                                    "type": resource_type}])
            raise

        return success_response(
            "Resource uploaded successfully",
            data={
                "id": resource_id,
                "url": upload_result['secure_url'],
                "type": resource_type,
                "filename": filename,
                "size": file_size,
                "cloudinary_public_id": upload_result['public_id']
            }
        ), 201

    except Exception as e:
        current_app.logger.exception("Resource upload error")
        return error_response("Failed to upload resource", 500)




# C-5 fix: removed ~185 lines of dead code here — two full endpoint
# implementations (per-partner and summary conversation analytics) that
# were left as inert triple-quoted string literals. Both depended on a
# ConversationAnalytics model that this file never actually imports, so
# they could not have run even if accidentally re-enabled. If
# conversation analytics are still wanted, they should be re-built as a
# tracked feature with a real import and route, not restored from here.

# ============================================================================
# HOMEWORK QUEUE
# ============================================================================

_MEDIA_CATEGORIES = ("images", "videos", "documents", "links")


def _classify_resource(resource):
    """Return ``(url, category, name, size)`` for a stored attachment, or None.

    One classifier for the list and the count endpoint (they used to
    classify differently, so the badge and the list disagreed). ``category``
    is one of images / videos / documents / links. Generic files and audio
    are filed under documents.
    """
    if isinstance(resource, str):
        url, declared, name, size = resource, None, resource.split("/")[-1], None
    elif isinstance(resource, dict):
        url = resource.get("url")
        declared = resource.get("type")
        name = resource.get("filename") or resource.get("name") or (url.split("/")[-1] if url else "Unknown")
        size = resource.get("size")
    else:
        return None
    if not url:
        return None

    kind = declared if isinstance(declared, str) and declared else detect_media_type(url)
    kind = kind.lower()
    if kind.startswith("image"):
        category = "images"
    elif kind.startswith("video"):
        category = "videos"
    elif kind == "link":
        category = "links"
    else:  # document, file, audio, application/*, unknown
        category = "documents"
    return url, category, name, size


_BODY_LINK = re.compile(r"https?://[^\s<>\"']+", re.IGNORECASE)


def _shared_items(resources, body):
    """Everything one message shared: its attachments, then links typed in the text."""
    items = [c for c in (_classify_resource(r) for r in resources or []) if c is not None]
    seen = {url for url, *_ in items}
    for match in _BODY_LINK.findall(body or ""):
        url = match.rstrip(".,;:!?)]}")
        if url not in seen and "://" in url and url.split("://", 1)[1]:
            seen.add(url)
            items.append((url, "links", url, None))
    return items


def _shared_media_messages_query(current_user_id, partner_id):
    """Messages with attachments or links between the two users, as the VIEWER sees them.

    Visibility is per viewer: a message the *partner* deleted for themselves
    (or a chat the partner cleared) must stay in this user's shared media -
    the previous query required both deleted_by_* flags to be false, so
    one person clearing their chat emptied the other's gallery.
    """
    return Message.query.filter(
        or_(
            and_(Message.sender_id == current_user_id, Message.receiver_id == partner_id,
                 Message.deleted_by_sender.is_(False)),
            and_(Message.sender_id == partner_id, Message.receiver_id == current_user_id,
                 Message.deleted_by_receiver.is_(False)),
        ),
        Message.is_deleted.is_(False),
        or_(
            # "No attachments" is stored as SQL NULL, JSON null or []. Compare the
            # JSON as text: PostgreSQL raises on json_array_length() of a JSON null.
            and_(cast(Message.resources, String).like("[%"),
                 cast(Message.resources, String) != "[]"),
            Message.body.ilike("%http://%"),
            Message.body.ilike("%https://%"),
        ),
    )


@messages_bp.route("/messages/shared-media/<int:partner_id>", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_shared_media(current_user, partner_id):
    """
    Shared media (images, videos, documents, links) with a partner.

    Query params:
    - type: images|videos|documents|links|all (default all)
    - limit: messages per page (default 50, 1..200)
    - page: page number (default 1)

    ``counts`` are totals across the whole conversation (not just this page).
    """
    try:
        if not can_message(current_user.id, partner_id):
            return error_response("You must be connected to view shared media", 403)

        media_type = request.args.get("type", "all").lower()
        if media_type != "all" and media_type not in _MEDIA_CATEGORIES:
            return error_response("type must be one of: all, " + ", ".join(_MEDIA_CATEGORIES), 422)
        try:
            limit = int(request.args.get("limit", 50))
            page = int(request.args.get("page", 1))
        except ValueError:
            return error_response("limit and page must be positive integers", 422)
        if limit < 1 or page < 1:
            return error_response("limit and page must be positive integers", 422)
        limit = min(limit, 200)

        query = _shared_media_messages_query(current_user.id, partner_id)
        paginated = query.order_by(Message.sent_at.desc(), Message.id.desc()).paginate(
            page=page, per_page=limit, error_out=False)

        partner_user = User.query.get(partner_id)
        sender_map = {current_user.id: current_user, partner_id: partner_user}

        buckets = {name: [] for name in _MEDIA_CATEGORIES}
        all_media = []
        for message in paginated.items:
            sender = sender_map.get(message.sender_id)
            meta = {
                "message_id": message.id,
                "sent_at": _utc_iso(message.sent_at),
                "from_me": message.sender_id == current_user.id,
                "sender": {
                    "id": sender.id, "name": sender.name,
                    "username": sender.username, "avatar": sender.avatar,
                } if sender else None,
            }
            for url, category, name, size in _shared_items(message.resources, message.body):
                item = {"url": url, "type": category, "name": name, "size": size, **meta}
                buckets[category].append(item)
                all_media.append(item)

        filtered = all_media if media_type == "all" else buckets[media_type]

        return jsonify({
            "status": "success",
            "data": {
                "partner": {
                    "id": partner_user.id, "username": partner_user.username,
                    "name": partner_user.name, "avatar": partner_user.avatar,
                } if partner_user else None,
                "media": filtered,
                "counts": _shared_media_counts(current_user.id, partner_id),
                "pagination": {
                    "page": page,
                    "per_page": limit,
                    "total": paginated.total,   # messages that shared something
                    "pages": paginated.pages,
                    "has_next": paginated.has_next,
                    "has_prev": paginated.has_prev,
                },
                "filter": {"type": media_type, "showing": len(filtered)},
            },
        })

    except Exception:
        current_app.logger.exception("Get shared media error")
        return error_response("Failed to load shared media", 500)


def _shared_media_counts(current_user_id, partner_id):
    """Shared item counts by category across the whole conversation.

    Only the two columns needed are loaded (not whole message rows).
    """
    counts = {name: 0 for name in _MEDIA_CATEGORIES}
    rows = (
        _shared_media_messages_query(current_user_id, partner_id)
        .with_entities(Message.resources, Message.body)
        .all()
    )
    for resources, body in rows:
        for _url, category, _name, _size in _shared_items(resources, body):
            counts[category] += 1
    counts["total"] = sum(counts[name] for name in _MEDIA_CATEGORIES)
    return counts


def detect_media_type(url):
    """
    Detect media type from URL extension or Cloudinary metadata
    
    Returns: image, video, document, or link
    """
    if not url:
        return "unknown"
    
    url_lower = url.lower()
    
    # Image extensions
    if any(ext in url_lower for ext in ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '/image/']):
        return "image"
    
    # Video extensions
    if any(ext in url_lower for ext in ['.mp4', '.webm', '.mov', '.avi', '.mkv', '/video/']):
        return "video"
    
    # Document extensions
    if any(ext in url_lower for ext in ['.pdf', '.doc', '.docx', '.txt', '.xls', '.xlsx', '.ppt', '.pptx', '/raw/']):
        return "document"
    
    # Check if it's a Cloudinary URL (typically contains 'cloudinary.com')
    if 'cloudinary.com' in url_lower:
        if '/image/' in url_lower:
            return "image"
        elif '/video/' in url_lower:
            return "video"
        elif '/raw/' in url_lower:
            return "document"
    
    # Default to link for external URLs
    if url.startswith('http://') or url.startswith('https://'):
        return "link"
    
    return "unknown"

@messages_bp.route("/messages/shared-media/<int:partner_id>/count", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_shared_media_count(current_user, partner_id):
    """Counts of shared media by type (lightweight, for badges)."""
    try:
        if not can_message(current_user.id, partner_id):
            return error_response("Not authorized", 403)
        return jsonify({
            "status": "success",
            "data": {"counts": _shared_media_counts(current_user.id, partner_id)},
        })
    except Exception:
        current_app.logger.exception("Get media count error")
        return error_response("Failed to get media count", 500)


@messages_bp.route("/messages/<int:message_id>/delete-for-everyone", methods=["DELETE"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def delete_message_for_everyone(current_user, message_id):
    """
    HORIZONTAL SCALING BATCH 4 (see 01-DESIGN-horizontal-scaling.md §13,
    and services/direct_message_service.py's module docstring for the
    exact bugs closed here): now delegates to
    direct_message_service.delete_message_for_everyone, fixing a REAL
    permission gap (this route previously had no 5-minute window at all —
    WS enforces one) and a genuine DATA-MODEL inconsistency (this route
    only ever set is_deleted=True; several other queries in this file
    filter on deleted_by_sender/deleted_by_receiver without checking
    is_deleted, so a REST-deleted message could still surface in shared
    media or unread counts). Now sets the identical fields WS does. Also
    now broadcasts to the other party, previously silent.
    """
    from services import direct_message_service as dms

    try:
        try:
            result = dms.delete_message_for_everyone(user_id=current_user.id, message_id=message_id)
        except dms.MessageNotFoundError as e:
            return error_response(str(e), 404)
        except dms.PermissionDeniedError as e:
            return error_response(str(e), 403)
        except dms.DeleteWindowExpiredError as e:
            return error_response(str(e), 403)

        try:
            from services.websocket_messages import message_ws_manager
            message_ws_manager.emit_to_user(result.receiver_id, 'message_deleted_for_everyone', {
                'message_id': message_id
            })
        except Exception as ws_err:
            current_app.logger.warning(
                f"[DELETE_FOR_EVERYONE_WS_FAILED] message_id={message_id} error={ws_err!r}"
            )

        return success_response("Message deleted succesfully")
    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Delete message error")
        return error_response("Failed to delete message", 500)
    
@messages_bp.route("/messages/<int:message_id>/delete-for-me", methods=["DELETE"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def delete_message(current_user, message_id):
    """
    HORIZONTAL SCALING BATCH 4: now delegates to
    direct_message_service.delete_message_for_me, matching WS exactly
    (data model already matched — the only real gap was the missing
    broadcast to the deleting user's own other sessions/tabs, mirroring
    WS's 'message_deleted_for_you' emit).
    """
    from services import direct_message_service as dms

    try:
        try:
            result = dms.delete_message_for_me(user_id=current_user.id, message_id=message_id)
        except dms.MessageNotFoundError as e:
            return error_response(str(e), 404)
        except dms.PermissionDeniedError as e:
            return error_response(str(e), 403)

        try:
            from services.websocket_messages import message_ws_manager
            message_ws_manager.emit_to_user(current_user.id, 'message_deleted_for_you', {
                'message_id': message_id
            })
        except Exception as ws_err:
            current_app.logger.warning(
                f"[DELETE_FOR_ME_WS_FAILED] message_id={message_id} error={ws_err!r}"
            )

        return success_response("Message deleted succesfully")
    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Delete message error")
        return error_response("Failed to delete message", 500)
        
        
        
@messages_bp.route("/messages/clear/<int:partner_id>", methods=["DELETE"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def clear_conversation(current_user, partner_id):
    try:
        # Messages I sent to partner — mark deleted_by_sender
        Message.query.filter(
            Message.sender_id == current_user.id,
            Message.receiver_id == partner_id
        ).update({"deleted_by_sender": True}, synchronize_session=False)

        # Messages partner sent me — mark deleted_by_receiver
        Message.query.filter(
            Message.sender_id == partner_id,
            Message.receiver_id == current_user.id
        ).update({"deleted_by_receiver": True}, synchronize_session=False)

        db.session.commit()
        return success_response("Chat history cleared")

    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Clear chat error")
        return error_response("Failed to clear chat", 500)
@messages_bp.route("/messages/conversations", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_conversations(current_user):
    """
    Get all conversations for current user.
    Shows list like WhatsApp with last message preview.
    Includes all connections, even those with no messages yet.
    Last message preview respects per-user soft-deletes — a message
    deleted for me never shows as the preview on my end.
    """
    try:
        # Accepted connections, plus ones the user (or the partner) blocked:
        # a blocked partner must stay in the list so the history remains
        # reachable and the UI can offer "unblock". Before this the blocked
        # status was filtered out here, which made is_blocked_by_me below
        # unreachable.
        connections = Connection.query.filter(
            or_(
                Connection.requester_id == current_user.id,
                Connection.receiver_id == current_user.id
            ),
            Connection.status.in_(("accepted", "blocked"))
        ).all()

        # Extract all connected user IDs
        connected_user_ids = set()
        for conn in connections:
            partner_id = conn.receiver_id if conn.requester_id == current_user.id else conn.requester_id
            connected_user_ids.add(partner_id)

        # Document 4 §4 (C-3): the previous implementation loaded every
        # message the user ever sent/received into memory and grouped it in
        # Python — unbounded, and only two things are actually needed per
        # partner: (a) an unread COUNT, and (b) the single most recent
        # visible message. Neither needs the full history in memory.
        #
        # (a) Unread counts — a GROUP BY aggregate, never hydrates full rows.
        # Same definition as the badge / socket count (blocked or removed
        # partners contribute nothing).
        unread_rows = (
            dms.unread_messages_query(current_user.id)
            .with_entities(Message.sender_id, func.count(Message.id))
            .group_by(Message.sender_id)
            .all()
        )
        unread_count_by_partner = {sender_id: cnt for sender_id, cnt in unread_rows}

        # (b) Most recent visible message per partner — a windowed query
        # (same ROW_NUMBER()-per-partition technique posts/crud.py::get_feed
        # already uses for its top-2-comments-per-post query), bounded by
        # BOTH a date window and a per-partner message cap (Option D):
        #   - date window: only messages from the last 90 days are considered
        #   - message cap: within that window, only the 200 most recent
        #     messages per partner are ever materialized/ranked
        # This keeps the preview accurate for active conversations (whose
        # latest message is always well inside 200) while putting a hard
        # ceiling on how much a single very chatty conversation can force
        # the window function to rank, independent of the date window.
        RECENT_WINDOW_DAYS = 90
        MAX_MESSAGES_PER_PARTNER = 200
        window_cutoff = datetime.datetime.utcnow() - datetime.timedelta(days=RECENT_WINDOW_DAYS)

        partner_expr = case(
            (Message.sender_id == current_user.id, Message.receiver_id),
            else_=Message.sender_id,
        )

        visibility_filter = and_(
            Message.is_deleted == False,
            or_(
                and_(Message.sender_id == current_user.id, Message.deleted_by_sender == False),
                and_(Message.receiver_id == current_user.id, Message.deleted_by_receiver == False),
            )
        )

        rank_col = func.row_number().over(
            partition_by=partner_expr,
            order_by=Message.sent_at.desc()
        ).label("rn")

        # Stage 1: cap each partner's candidate pool to their most recent
        # MAX_MESSAGES_PER_PARTNER messages within the date window.
        capped_subq = (
            db.session.query(Message, partner_expr.label("partner_id"), rank_col)
            .filter(
                or_(
                    Message.sender_id == current_user.id,
                    Message.receiver_id == current_user.id
                ),
                Message.sent_at >= window_cutoff,
                visibility_filter,
            )
            .subquery()
        )
        CappedMessageAlias = aliased(Message, capped_subq)
        capped_pool = (
            db.session.query(CappedMessageAlias, capped_subq.c.partner_id)
            .filter(capped_subq.c.rn <= MAX_MESSAGES_PER_PARTNER)
            .subquery()
        )

        # Stage 2: within the capped pool, take the single latest message
        # per partner. capped_pool already carries every Message column
        # (via CappedMessageAlias) plus partner_id — no need to re-select
        # sent_at separately, avoiding a duplicate-column subquery.
        final_rank_col = func.row_number().over(
            partition_by=capped_pool.c.partner_id,
            order_by=capped_pool.c.sent_at.desc()
        ).label("rn")
        ranked_subq = (
            db.session.query(capped_pool, final_rank_col)
            .subquery()
        )

        MessageAlias = aliased(Message, ranked_subq)
        last_messages_raw = (
            db.session.query(MessageAlias, ranked_subq.c.partner_id)
            .filter(ranked_subq.c.rn == 1)
            .all()
        )

        last_msg_by_partner = {}
        for msg, partner_id in last_messages_raw:
            if partner_id in connected_user_ids:
                last_msg_by_partner[partner_id] = msg

        # Group by conversation partner (now just assembling the two pieces
        # above, not iterating the full message history)
        conversations = {}
        for partner_id in connected_user_ids:
            conversations[partner_id] = {
                "partner_id": partner_id,
                "unread_count": unread_count_by_partner.get(partner_id, 0)
            }

        # ── Batch pre-loads (eliminates N+1 queries) ─────────────────────────

        all_partner_ids = list(conversations.keys())

        # 1. Batch load all partner User objects in one query
        partner_users = {}
        if all_partner_ids:
            partner_users = {
                u.id: u for u in User.query.filter(User.id.in_(all_partner_ids)).all()
            }

        # 2. Batch load all blocked connections in one query (replaces 2-per-partner loop)
        blocked_by_me_set = set()
        blocked_by_partner_set = set()
        if all_partner_ids:
            blocked_connections = Connection.query.filter(
                or_(
                    and_(
                        Connection.requester_id == current_user.id,
                        Connection.receiver_id.in_(all_partner_ids),
                        Connection.status == 'blocked'
                    ),
                    and_(
                        Connection.requester_id.in_(all_partner_ids),
                        Connection.receiver_id == current_user.id,
                        Connection.status == 'blocked'
                    )
                )
            ).all()
            # C-3 fix: classify by blocked_by_id (unambiguous) rather than by
            # requester_id position — the requester of the original
            # connection request is not necessarily the one who later
            # blocked the other side.
            for bc in blocked_connections:
                other_id = bc.receiver_id if bc.requester_id == current_user.id else bc.requester_id
                if bc.blocked_by_id == current_user.id:
                    blocked_by_me_set.add(other_id)
                elif bc.blocked_by_id == other_id:
                    blocked_by_partner_set.add(other_id)

        # Presence for the whole list in one Redis round trip.
        online_partner_ids = (
            presence_service.get_online_user_ids(all_partner_ids) if all_partner_ids else set()
        )

        # 3. last_msg_by_partner was already computed above via the windowed
        # SQL query — no Python re-scan of full message history needed here.

        # 4. Batch load reactions for all last messages in one query
        last_msg_ids = [msg.id for msg in last_msg_by_partner.values()]
        reactions_by_msg = {}
        if last_msg_ids:
            all_last_reactions = MessageReaction.query.filter(
                MessageReaction.message_id.in_(last_msg_ids)
            ).all()
            for r in all_last_reactions:
                # Keep only the first reaction per message (preview only needs one)
                if r.message_id not in reactions_by_msg:
                    reactions_by_msg[r.message_id] = r

        # ── Format conversations ──────────────────────────────────────────────

        conversations_list = []

        for partner_id, conv_data in conversations.items():
            partner = partner_users.get(partner_id)
            if not partner:
                continue

            conversation_obj = {
                "partner": {
                    "id": partner.id,
                    "username": partner.username,
                    "name": partner.name,
                    "avatar": partner.avatar,
                    "last_active": partner.last_active.isoformat() if partner.last_active else None
                },
                "partner_online": partner_id in online_partner_ids,
                "unread_count": conv_data["unread_count"],
            }

            conversation_obj['is_blocked_by_me']   = partner_id in blocked_by_me_set
            conversation_obj['blocked_by_partner'] = partner_id in blocked_by_partner_set

            last_message = last_msg_by_partner.get(partner_id)

            if last_message:
                # Build reaction data using pre-loaded reactions
                reaction_data = None
                message_reaction = reactions_by_msg.get(last_message.id)

                if message_reaction:
                    emoji = get_reaction_emoji(message_reaction.reaction_type)
                    reaction_summary = get_reaction_summary(last_message.id)
                    reaction_data = {
                        'message_id': last_message.id,
                        'user_id': current_user.id,
                        'reaction_type': message_reaction.reaction_type,
                        'emoji': emoji,
                        "reaction_text": reaction_summary,
                        'reacted_at': message_reaction.reacted_at.isoformat() if message_reaction.reacted_at else None
                    }

                # Generate preview text
                last_message_text = ""
                if last_message.body:
                    last_message_text = last_message.body[:100]
                elif last_message.resources:
                    first_resource = last_message.resources[0]
                    if isinstance(first_resource, dict):
                        last_message_text = first_resource.get('type') or first_resource.get('resource_type') or 'Media'
                    else:
                        last_message_text = detect_media_type(first_resource)

                conversation_obj["last_message"] = {
                    "id": last_message.id,
                    "preview": last_message_text,
                    "is_typing": False,
                    "sent_at": _utc_iso(last_message.sent_at),
                    "body": last_message.body,
                    "status": last_message.status if hasattr(last_message, 'status') else None,
                    "deleted_by_sender": last_message.deleted_by_sender,
                    "deleted_by_receiver": last_message.deleted_by_receiver,
                    'is_deleted': last_message.is_deleted,
                    "is_read": last_message.is_read,
                    "last_resource": last_message.resources[0] if last_message.resources else None,
                    "resources": last_message.resources,
                    "reaction_map": reaction_data,
                    "from_me": last_message.sender_id == current_user.id
                }
            else:
                # All messages deleted or no messages — show nothing
                conversation_obj["last_message"] = None

            conversations_list.append(conversation_obj)

        # Sort by last visible message time, conversations with no messages go to bottom
        def sort_key(conv):
            if conv.get("last_message"):
                return conv["last_message"]["sent_at"]
            return "0"  # no messages → sort to bottom

        conversations_list.sort(key=sort_key, reverse=True)

        return jsonify({
            "status": "success",
            "data": {
                "conversations": conversations_list,
                "total_unread": sum(c["unread_count"] for c in conversations_list),
                "total_conversations": len(conversations_list)
            }
        })

    except Exception as e:
        current_app.logger.exception("Get conversations error")
        return error_response("Failed to load conversations", 500)





@messages_bp.route("/messages/conversation/<int:partner_id>", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_conversation_messages(current_user, partner_id):
    """
    Get messages in conversation (newest window first, keyset-paginated).

    Query params:
    - limit: Messages per request (default: 50, max: 100). ``per_page`` is
      accepted as a legacy alias.
    - before_id: Return only messages older than this message id. Omit for
      the newest window; pass ``pagination.next_before_id`` from the
      previous response to load older history.
    - since: ISO timestamp (for gap-fill - only messages newer than this)

    The ``messages`` array is always in ascending (chronological) order
    within the returned window.
    """
    try:
        # Document 2 §3.4/§4: is_blocked_check() wrapper removed — it was a
        # one-line pass-through to is_user_blocked() (already imported above
        # via the routes.student.helpers shim), so this now calls it directly.
        is_blocked_by_me, blocked_by_partner = is_user_blocked(current_user.id, partner_id)
        is_either_blocked = is_blocked_by_me or blocked_by_partner

        # If not connected AND not blocked — truly unauthorized
        if not can_message(current_user.id, partner_id) and not is_either_blocked:
          return error_response("Must be connected to view messages", 403)
    
        
        limit = request.args.get("limit", type=int)
        if limit is None:
            limit = request.args.get("per_page", 50, type=int)
        limit = max(1, min(limit, 100))
        before_id = request.args.get("before_id", type=int)
        since = request.args.get("since")
        
        # Base query
        query = Message.query.filter(
            or_(
                and_(Message.sender_id == current_user.id, Message.receiver_id == partner_id),
                and_(Message.sender_id == partner_id, Message.receiver_id == current_user.id)
            ),
            # Exclude deleted
            or_(
                and_(Message.sender_id == current_user.id, Message.deleted_by_sender == False, Message.is_deleted == False),
                and_(Message.receiver_id == current_user.id, Message.deleted_by_receiver == False, Message.is_deleted == False)
            )
        )
        
        # Filter by timestamp if polling
        if since:
            try:
                since_dt = datetime.datetime.fromisoformat(since.replace('Z', '+00:00'))
                if since_dt.tzinfo is not None:
                    # messages.sent_at is stored as naive UTC
                    since_dt = since_dt.astimezone(datetime.timezone.utc).replace(tzinfo=None)
                query = query.filter(Message.sent_at > since_dt)
            except ValueError:
                return error_response("Invalid 'since' timestamp", 422)
        
        if before_id:
            query = query.filter(Message.id < before_id)

        # Newest window first. Fetch one extra row to learn whether older
        # history exists without a COUNT(*) on every call; ordering by id
        # keeps the cursor stable even if two inserts share a sent_at.
        window = query.order_by(Message.id.desc()).limit(limit + 1).all()
        has_more = len(window) > limit
        window = window[:limit]
        window.reverse()  # chronological order for the client
        
        # Format messages (one shared serialiser, batch-loaded reactions)
        partner_user = User.query.get(partner_id)
        users_cache = {current_user.id: current_user, partner_id: partner_user}
        reactions_map = build_reactions_map(msg.id for msg in window)
        messages_data = [
            serialize_message(msg, current_user.id, users_cache, reactions_map)
            for msg in window
        ]

        # NOTE: loading history deliberately does NOT mark anything as read.
        # It used to flip every unread message from the partner, including
        # ones outside the returned window, and was triggered by prefetches
        # and 'since' polling. Read state is set explicitly by the client
        # (mark_read socket event / POST mark-read) once messages are shown.

        return jsonify({
            "status": "success",
            "data": {
                "messages": messages_data,
                "is_blocked_by_me":   is_blocked_by_me,
                "blocked_by_partner": blocked_by_partner,
                "pagination": {
                    "limit": limit,
                    "has_more": has_more,
                    "next_before_id": window[0].id if (window and has_more) else None,
                }
            }
        })
        
    except Exception as e:
        current_app.logger.exception("Get conversation error")
        return error_response("Failed to load messages", 500)



# ============================================================================
# MESSAGE ACTIONS
# ============================================================================



@messages_bp.route("/messages/<int:message_id>/mark-read", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def mark_message_read(current_user, message_id):
    """
    Mark specific message as read.

    HORIZONTAL SCALING BATCH 4: broadcasts 'messages_read' to the sender
    via distributed presence, matching WS's handle_mark_read exactly —
    previously this route never notified the sender at all.

    Ownership/existence checks are kept INLINE here (not delegated to
    direct_message_service.mark_messages_read) because that function is
    built for the bulk case, where "some ids didn't match" is expected
    and silently skipped — collapsing that into this single-message route
    would have silently dropped this route's original, more precise
    404 (not found) vs 403 (not yours) distinction. mark_messages_read
    IS still used below for the actual mark+notify grouping, once
    ownership is already confirmed.
    """
    from services import direct_message_service as dms
    from services.websocket_messages import message_ws_manager
    from services import presence_service

    try:
        message = Message.query.get(message_id)
        if not message:
            return error_response("Message not found", 404)
        if message.receiver_id != current_user.id:
            return error_response("Can only mark received messages as read", 403)

        result = dms.mark_messages_read(user_id=current_user.id, message_ids=[message_id])

        if result.marked_count:
            for sender_id, msg_ids in result.sender_ids_to_notify.items():
                if presence_service.is_user_online(sender_id):
                    message_ws_manager.emit_to_user(sender_id, 'messages_read', {
                        'message_ids': msg_ids,
                        'reader_id': current_user.id,
                    })

        return success_response("Message marked as read")

    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Mark read error")
        return error_response("Failed to mark as read", 500)


@messages_bp.route("/messages/mark-all-read/<int:partner_id>", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def mark_all_read(current_user, partner_id):
    """
    Mark all messages from a user as read.

    HORIZONTAL SCALING BATCH 4: now broadcasts 'messages_read' to
    partner_id via distributed presence, matching WS's handle_mark_read
    (which notifies per-message-sender — here there's only ever one
    sender, partner_id, since this route is scoped to messages FROM that
    partner). Previously this route never notified anyone.
    """
    from services.websocket_messages import message_ws_manager
    from services import presence_service

    try:
        # mark_all_read is a "mark everything from this partner" bulk
        # operation, not an id-list operation — pulling every historical
        # message_id first just to hand them to an id-list function
        # (direct_message_service.mark_messages_read, used by
        # mark_message_read above for the single-id case) would be an
        # unbounded, wasteful query on a long conversation. Marks rows
        # directly here instead, with the sender-id grouping (needed for
        # the broadcast below) computed from the same query's results
        # BEFORE marking them read.
        to_mark = Message.query.filter(
            Message.sender_id == partner_id,
            Message.receiver_id == current_user.id,
            Message.is_read == False,
        ).all()

        marked_ids = [m.id for m in to_mark]
        now = datetime.datetime.utcnow()
        for m in to_mark:
            m.is_read = True
            m.read_at = now
        db.session.commit()

        marked_count = len(marked_ids)

        if marked_count:
            if presence_service.is_user_online(partner_id):
                message_ws_manager.emit_to_user(partner_id, 'messages_read', {
                    'message_ids': marked_ids,
                    'reader_id': current_user.id,
                })

        return success_response("All messages marked as read")

    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Mark all read error")
        return error_response("Failed to mark messages as read", 500)

@messages_bp.route("/messages/unread-count", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_unread_count(current_user):
    """
    Get total unread message count (for badge)
    """
    try:
        unread_count = dms.count_unread(current_user.id)

        return jsonify({
            "status": "success",
            "data": {
                "unread_count": unread_count
            }
        })
        
    except Exception as e:
        current_app.logger.exception("Unread count error")
        return error_response("Failed to get unread count", 500)




def _escape_like(value: str) -> str:
    """Escape LIKE wildcards so '%' and '_' in a query match literally."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@messages_bp.route("/messages/search", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def search_messages(current_user):
    """
    Search messages by content or sender
    
    Query params:
    - q: Search query
    - partner_id: Filter by conversation (optional)
    """
    try:
        query_str = request.args.get("q", "").strip()
        partner_id = request.args.get("partner_id", type=int)

        if not query_str:
            return error_response("Search query required", 422)
        if len(query_str) > 100:
            return error_response("Search query too long (max 100 characters)", 422)

        pattern = f"%{_escape_like(query_str)}%"

        # Only what the searcher can still see: messages they deleted for
        # themselves, cleared, or that were deleted for everyone must not be
        # searchable, and neither may messages with people they are no
        # longer connected to (history is not viewable either).
        visible = and_(
            Message.is_deleted.is_(False),
            or_(
                and_(Message.sender_id == current_user.id, Message.deleted_by_sender.is_(False)),
                and_(Message.receiver_id == current_user.id, Message.deleted_by_receiver.is_(False)),
            ),
        )
        partner_case = case(
            (Message.sender_id == current_user.id, Message.receiver_id),
            else_=Message.sender_id,
        )
        connected_partner_ids = dms._accepted_partner_ids(current_user.id)

        query = Message.query.filter(
            visible,
            partner_case.in_(select(connected_partner_ids.c[0])),
            Message.body.ilike(pattern, escape="\\"),
        )

        # Filter by partner if specified
        if partner_id:
            query = query.filter(
                or_(
                    and_(Message.sender_id == current_user.id, Message.receiver_id == partner_id),
                    and_(Message.sender_id == partner_id, Message.receiver_id == current_user.id)
                )
            )
        
        results = query.order_by(Message.sent_at.desc()).limit(50).all()

        # N+1 fix (Document 4 §4): batch-load every distinct partner across
        # the result set in one query instead of one User.query.get() per
        # result row (results can span many different conversations, unlike
        # get_shared_media's single-partner case above).
        partner_ids_in_results = {
            (msg.receiver_id if msg.sender_id == current_user.id else msg.sender_id)
            for msg in results
        }
        partners_map = (
            {u.id: u for u in User.query.filter(User.id.in_(partner_ids_in_results)).all()}
            if partner_ids_in_results else {}
        )

        results_data = []
        for msg in results:
            partner = partners_map.get(
                msg.receiver_id if msg.sender_id == current_user.id else msg.sender_id
            )
            
            results_data.append({
                "message_id": msg.id,
                "partner": {
                    "id": partner.id,
                    "username": partner.username,
                    "name": partner.name
                } if partner else None,
                "body": (msg.body or "")[:200],
                "sent_at": _utc_iso(msg.sent_at),
                "from_me": msg.sender_id == current_user.id
            })
        
        return jsonify({
            "status": "success",
            "data": {
                "results": results_data,
                "count": len(results_data)
            }
        })
        
    except Exception as e:
        current_app.logger.exception("Search messages error")
        return error_response("Failed to search messages", 500)


@messages_bp.route("/messages/can-message/<int:user_id>", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def check_can_message(current_user, user_id):
    """
    Check if current user can message another user
    Returns permission status and reason
    """
    try:
        if user_id == current_user.id:
            return jsonify({
                "status": "success",
                "data": {
                    "can_message": False,
                    "reason": "Cannot message yourself"
                }
            })
        
        target_user = User.query.get(user_id)
        if not target_user:
            return jsonify({
                "status": "success",
                "data": {
                    "can_message": False,
                    "reason": "User not found"
                }
            })
        
        # Check if blocked
        block = Connection.query.filter(
            or_(
                and_(Connection.requester_id == current_user.id, Connection.receiver_id == user_id),
                and_(Connection.requester_id == user_id, Connection.receiver_id == current_user.id)
            ),
            Connection.status == "blocked"
        ).first()
        
        if block:
            return jsonify({
                "status": "success",
                "data": {
                    "can_message": False,
                    "reason": "User is blocked"
                }
            })
        
        # Check if connected
        if can_message(current_user.id, user_id):
            return jsonify({
                "status": "success",
                "data": {
                    "can_message": True,
                    "reason": "Connected"
                }
            })
        
        # Not connected - check if pending connection
        pending = Connection.query.filter(
            or_(
                and_(Connection.requester_id == current_user.id, Connection.receiver_id == user_id),
                and_(Connection.requester_id == user_id, Connection.receiver_id == current_user.id)
            ),
            Connection.status == "pending"
        ).first()
        
        if pending:
            if pending.requester_id == current_user.id:
                reason = "Connection request pending - waiting for acceptance"
            else:
                reason = "User sent you a connection request - accept to message"
        else:
            reason = "Not connected - send connection request to message"
        
        return jsonify({
            "status": "success",
            "data": {
                "can_message": False,
                "reason": reason,
                "can_connect": not pending
            }
        })
        
    except Exception as e:
        current_app.logger.exception("Check can message error")
        return error_response("Failed to check messaging permission", 500)


@messages_bp.route("/messages/block/<int:user_id>", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def block_user_messaging(current_user, user_id):
    """
    C-3 fix: delegates to the same helpers.block_connection() used by
    connections.py::block_user, instead of independently re-owning the row
    by swapping requester_id/receiver_id. Blocking a user via /messages/block
    and via /connections/block now always produce the identical result.
    """
    try:
        if user_id == current_user.id:
            return error_response("Cannot block yourself")

        target_user = User.query.get(user_id)
        if not target_user:
            return error_response("User not found", 404)

        block_connection(current_user.id, user_id)
        db.session.commit()
        return success_response("User blocked from messaging")

    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Block user error")
        return error_response("Failed to block user", 500)


@messages_bp.route("/messages/unblock/<int:user_id>", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def unblock_user_messaging(current_user, user_id):
    """
    C-3 fix: delegates to the shared helpers.unblock_connection().

    Audit CON-02: unblocking now DELETES the row (identical to
    /connections/unblock). It used to restore status="accepted", which
    turned "block a stranger, then unblock" into a mutual connection that
    neither user ever agreed to (and made can_message() true). To talk again
    the two users must go through a normal connection request.
    """
    try:
        success, error_message = unblock_connection(current_user.id, user_id)

        if not success:
            status_code = 403 if error_message == "Not authorized" else 404
            return error_response(error_message, status_code)

        db.session.commit()
        return success_response("User unblocked")

    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Unblock user error")
        return error_response("Failed to unblock user", 500)


@messages_bp.route("/messages/report/<int:message_id>", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def report_message(current_user, message_id):
    """
    Report inappropriate message
    
    Body: {
        "reason": "spam",
        "description": "Additional details"
    }
    """
    try:
        message = Message.query.get(message_id)

        # A message the reporter can no longer see (deleted for everyone, or
        # for them) looks the same as one that doesn't exist.
        if (not message or message.is_deleted
                or (message.receiver_id == current_user.id and message.deleted_by_receiver)):
            return error_response("Message not found", 404)

        if message.receiver_id != current_user.id:
            return error_response("Can only report messages sent to you", 403)

        data = request.get_json(silent=True) or {}
        reason = (data.get("reason") or "").strip()
        description = (data.get("description") or "").strip()[:2000]

        # Matches PostReport's valid_reasons (routes/student/posts/crud.py)
        # so moderators see one consistent set of reasons across both
        # post and message reports.
        valid_reasons = ["spam", "harassment", "inappropriate", "misinformation", "other"]
        if reason not in valid_reasons:
            return error_response(f"Reason must be one of: {', '.join(valid_reasons)}")

        # Batch 5 fix: this used to only write a log line
        # ("For now, we'll log it" — see the model's own docstring for
        # the full story) and never actually persisted anything, so no
        # message report has ever been reviewable. Now creates a real
        # MessageReport row, the same way post reports already work.
        existing = MessageReport.query.filter_by(
            message_id=message_id,
            reported_by=current_user.id,
            status="pending"
        ).first()
        if existing:
            return error_response("You've already reported this message", 409)

        report = MessageReport(
            message_id=message_id,
            reported_by=current_user.id,
            reason=reason,
            description=description,
            content_snapshot=message_snapshot(message),
        )
        db.session.add(report)
        db.session.commit()

        return success_response("Report submitted. Our team will review it.")

    except IntegrityError:
        # A concurrent duplicate lost to uq_message_reports_pending_per_reporter.
        db.session.rollback()
        return error_response("You've already reported this message", 409)

    except Exception as e:
        db.session.rollback()
        current_app.logger.exception("Report message error")
        return error_response("Failed to report message", 500)