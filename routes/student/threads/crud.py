"""
StudyHub - Threads: Thread CRUD (create, details, update, delete, close/reopen, avatar, settings)

Split from threads.py per Document 1 (Architecture Refactor) §2.2 as part
of Phase 2 (God-file splitting). This is a pure move — function bodies,
decorators, routes, and logic are unchanged from the original threads.py,
EXCEPT for the Document 3 §3 upload-validation wiring in
upload_thread_avatar (this phase, Phase 4).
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
    Post, Connection,
    Mention, OnboardingDetails,
    ThreadMeetingNote,
)
from extensions import db
from routes.student.helpers import (
    token_required, success_response, error_response
)
from errors import ValidationError

from services.ai_provider_service import call_ai_response
from services.thread_authorization import is_moderator_or_creator, require_moderator_or_creator
from services import notification_service
from services.activity_service import record_live_activity
# Phase 5b (Document 4 §1): WRITE_HEAVY for thread create/update/delete/
# settings mutations.
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key

import sys
import os
import re as _re
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

threads_crud_bp = Blueprint("threads_crud", __name__)
@threads_crud_bp.route("/", methods=["GET"])
@token_required
def threads_page(current_user):
    return render_template('threads/threads.html')


# ============================================================================
# HELPER FUNCTIONS
# ============================================================================

def _created_response(current_user, created, message, standalone):
    """Shared success path for both creation endpoints (commit + notify)."""
    from services.thread_service import invalidate_department_stats, notify_added_members

    thread = created.thread
    db.session.commit()
    notify_added_members(current_user, created)
    invalidate_department_stats()

    record_live_activity(
        current_user.id,
        'thread_created',
        {
            'thread_id': thread.id,
            'thread_title': thread.title,
            'department': thread.department,
            'is_open': thread.is_open,
        },
        scope='global',
    )

    payload = {
        "id": thread.id, "title": thread.title,
        "max_members": thread.max_members,
        "member_count": thread.member_count,
        "created_at": thread.created_at.isoformat(),
    }
    if standalone:
        payload["is_standalone"] = True
    return success_response(
        message,
        data={
            "thread": payload,
            "added_members": [
                {"id": u.id, "username": u.username, "name": u.name}
                for u in created.added_members
            ],
        },
    ), 201


def _create_thread_from_request(current_user, *, standalone):
    from services.thread_service import ThreadValidationError, create_thread_row

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error_response("Request body must be a JSON object")
    try:
        created = create_thread_row(
            current_user,
            title=data.get("title"),
            description=data.get("description"),
            tags=data.get("tags"),
            max_members=data.get("max_members"),
            requires_approval=data.get("requires_approval", True),
            # `resource` (legacy) or `avatar` (what the feed sends: a URL
            # string or an uploaded-resource object).
            avatar=data.get("resource") or data.get("avatar"),
            post_id=None if standalone else data.get("post_id"),
            member_ids=data.get("member_ids"),
        )
        return _created_response(
            current_user, created,
            "Standalone thread created!" if standalone else "Thread created successfully!",
            standalone,
        )
    except ThreadValidationError as e:
        db.session.rollback()
        return error_response(str(e), e.status)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Create thread error: {e}", exc_info=True)
        return error_response("Failed to create thread")


@threads_crud_bp.route("/threads/create", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def create_thread(current_user):
    """Create a thread, optionally attached to one of the caller's posts."""
    return _create_thread_from_request(current_user, standalone=False)


@threads_crud_bp.route("/threads/create-standalone", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def create_standalone_thread(current_user):
    """Create thread WITHOUT a post (standalone study group)."""
    return _create_thread_from_request(current_user, standalone=True)


# ============================================================================
# THREAD DETAILS (legacy POST endpoint — still used by frontend)
# ============================================================================

@threads_crud_bp.route("/threads/<int:resource_id>/details", methods=["POST"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def thread_details(current_user, resource_id):
    try:
        user = User.query.get(current_user.id)
        if not user:
            return error_response("User not found")

        data       = request.get_json() or {}
        type_param = data.get("type")
        thread_id  = resource_id

        if type_param == "post":
            thread = Thread.query.filter_by(post_id=resource_id).first()
            if not thread:
                return error_response("Thread not found for this post")
            thread_id = thread.id

        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found")

        members_data  = []
        # TH-11: only members see the roster (same rule as GET /threads/<id>).
        # Everyone else gets the public summary and the member count only.
        is_member = ThreadMember.query.filter_by(
            thread_id=thread.id, student_id=user.id
        ).first() is not None
        thread_members = (
            ThreadMember.query.filter_by(thread_id=thread.id).all() if is_member else []
        )

        # N+1 fix (Document 4 §4, extended to thread_details while already
        # in this file): batch-load member authors, their onboarding rows,
        # and their connection status with the current user — 3 queries for
        # the whole member list instead of 3 queries per member.
        member_ids = [m.student_id for m in thread_members]
        authors_map = {u.id: u for u in User.query.filter(User.id.in_(member_ids)).all()} if member_ids else {}

        onboarding_map = {
            o.user_id: o for o in OnboardingDetails.query.filter(
                OnboardingDetails.user_id.in_(member_ids)
            ).all()
        } if member_ids else {}

        other_member_ids = [mid for mid in member_ids if mid != user.id]
        connections_map = {}
        if other_member_ids:
            conns = Connection.query.filter(
                or_(
                    and_(Connection.requester_id == user.id, Connection.receiver_id.in_(other_member_ids)),
                    and_(Connection.receiver_id == user.id, Connection.requester_id.in_(other_member_ids))
                )
            ).all()
            for c in conns:
                other = c.receiver_id if c.requester_id == user.id else c.requester_id
                connections_map[other] = c.status

        for member in thread_members:
            author = authors_map.get(member.student_id)
            if not author:
                continue
            connection_status = connections_map.get(author.id)
            onboarding = onboarding_map.get(author.id)
            class_level = onboarding.class_level if onboarding else None
            department  = onboarding.department  if onboarding else None

            members_data.append({
                "id":                author.id,
                "name":              author.name,
                "username":          author.username,
                "avatar":            author.avatar,
                "connection_status": connection_status,
                "reputation":        author.reputation,
                "reputation_level":  author.reputation_level,
                "department":        department,
                "class_level":       class_level,
            })

        creator    = User.query.get(thread.creator_id) if thread.creator_id else None
        thread_data = {
            "id":               thread.id,
            "title":            thread.title,
            "description":      thread.description,
            "department":       thread.department,
            "tags":             thread.tags or [],
            "member_count":     thread.member_count,
            "max_members":      thread.max_members,
            "requires_approval":thread.requires_approval,
            "created_at":       thread.created_at.isoformat(),
            "last_activity":    thread.last_activity.isoformat(),
            "total_users":      len(members_data) if is_member else thread.member_count,
            "is_member":        is_member,
            "members_data":     members_data,
            "creator": {
                "id": creator.id, "username": creator.username,
                "name": creator.name, "avatar": creator.avatar,
                "reputation_level": creator.reputation_level
            } if creator else None,
        }

        return jsonify({"status": "success", "data": {"thread": thread_data}})

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"thread_details error: {e}", exc_info=True)
        return error_response("Failed to load thread details")


# ============================================================================
# DISCOVERY: DEPARTMENTS
# ============================================================================

@threads_crud_bp.route("/threads/<int:thread_id>/close", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def close_thread(current_user, thread_id):
    """
    Close thread: stops NEW join requests only.
    Does NOT block existing members from messaging.
    """
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can close thread", 403)
        if not thread.is_open:
            return error_response("Thread is already closed", 409)

        thread.is_open = False
        db.session.commit()
        from services.thread_service import invalidate_department_stats
        invalidate_department_stats()
        return success_response("Thread closed - no more join requests will be accepted")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Close thread error: {str(e)}")
        return error_response("Failed to close thread")


@threads_crud_bp.route("/threads/<int:thread_id>/reopen", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def reopen_thread(current_user, thread_id):
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can reopen thread", 403)
        if thread.is_open:
            return error_response("Thread is already open", 409)

        thread.is_open = True
        db.session.commit()
        from services.thread_service import invalidate_department_stats
        invalidate_department_stats()
        return success_response("Thread reopened - now accepting join requests")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Reopen thread error: {str(e)}")
        return error_response("Failed to reopen thread")


def _set_max_members(thread_id: int, new_max: int) -> bool:
    """
    Lower/raise capacity atomically (TH-14): the new limit is only applied if
    it is still >= the live member_count, so a join that lands between our
    read and write can never leave member_count > max_members.
    """
    updated = Thread.query.filter(
        Thread.id == thread_id,
        Thread.member_count <= new_max,
    ).update({Thread.max_members: new_max}, synchronize_session=False)
    return updated == 1


@threads_crud_bp.route("/threads/<int:thread_id>", methods=["PATCH"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def update_thread(current_user, thread_id):
    """Update thread details (creator only)."""
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can update thread", 403)

        from services.thread_service import (
            ThreadValidationError, clean_description, clean_tags, clean_title,
            coerce_max_members,
        )

        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error_response("Request body must be a JSON object")
        changes = []

        try:
            if "title" in data:
                thread.title = clean_title(data["title"])
                changes.append("title")

            if "description" in data:
                thread.description = clean_description(data["description"])
                changes.append("description")

            if "tags" in data:
                thread.tags = clean_tags(data["tags"])
                changes.append("tags")

            if "max_members" in data:
                new_max = coerce_max_members(data["max_members"])
                if not _set_max_members(thread_id, new_max):
                    db.session.rollback()
                    return error_response(
                        "Max members cannot be lower than the current member count"
                    )
                changes.append("max_members")
        except ThreadValidationError as e:
            db.session.rollback()
            return error_response(str(e), e.status)

        if changes:
            db.session.commit()

            # Issue 6: Broadcast metadata change to all member personal rooms
            try:
                from services.websocket_threads import thread_ws_manager
                update_payload = {
                    "thread_id":          thread_id,
                    "changes":            changes,
                    "title":              thread.title       if "title"       in changes else None,
                    "description":        thread.description if "description" in changes else None,
                    "tags":               thread.tags        if "tags"        in changes else None,
                    "max_members":        thread.max_members if "max_members" in changes else None,
                    "requires_approval":  None,
                    "avatar":             None,
                }
                memberships = ThreadMember.query.filter_by(thread_id=thread_id).all()
                for m in memberships:
                    thread_ws_manager.notify_user(m.student_id, "thread_updated", update_payload)
            except Exception as ws_err:
                current_app.logger.warning(
                    f"[UPDATE_THREAD_WS_FAILED] thread_id={thread_id} error={ws_err!r}"
                )

            return success_response("Thread updated", data={"changes": changes})
        return success_response("No changes made")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Update thread error: {str(e)}")
        return error_response("Failed to update thread")


@threads_crud_bp.route("/threads/<int:thread_id>", methods=["DELETE"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def delete_thread(current_user, thread_id):
    """
    Delete a thread (creator only).

    TH-24 / TH-20: rows are removed with set-based DELETEs (no per-message ORM
    cascade loading), everything happens in ONE transaction, and notifications,
    the realtime broadcast, room closing and file removal only run AFTER the
    commit - a failed delete can no longer tell members that the thread is gone.
    """
    try:
        from sqlalchemy import select
        from models import (
            Mention, ThreadJoinRequest, ThreadMeetingNote, ThreadMessage,
            ThreadMessageAttachment, ThreadMessageReaction,
            ThreadUpload,
        )

        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can delete thread", 403)

        title = thread.title
        other_member_ids = [
            row[0] for row in db.session.query(ThreadMember.student_id)
            .filter(ThreadMember.thread_id == thread_id,
                    ThreadMember.student_id != current_user.id).all()
        ]
        # Registered files, captured before the rows disappear.
        file_refs = [
            {"cloudinary_public_id": u.public_id,
             "type": u.resource_type if u.resource_type in ("image", "video") else "file"}
            for u in ThreadUpload.query.filter_by(thread_id=thread_id).all()
        ]

        msg_ids = select(ThreadMessage.id).where(ThreadMessage.thread_id == thread_id)
        ThreadMessageReaction.query.filter(
            ThreadMessageReaction.message_id.in_(msg_ids)).delete(synchronize_session=False)
        ThreadMessageAttachment.query.filter(
            ThreadMessageAttachment.message_id.in_(msg_ids)).delete(synchronize_session=False)
        Mention.query.filter(
            Mention.mentioned_in_type == "thread_message",
            Mention.mentioned_in_id.in_(msg_ids),
        ).delete(synchronize_session=False)
        ThreadMessage.query.filter_by(thread_id=thread_id).delete(synchronize_session=False)
        ThreadJoinRequest.query.filter_by(thread_id=thread_id).delete(synchronize_session=False)
        ThreadMeetingNote.query.filter_by(thread_id=thread_id).delete(synchronize_session=False)
        ThreadUpload.query.filter_by(thread_id=thread_id).delete(synchronize_session=False)
        ThreadMember.query.filter_by(thread_id=thread_id).delete(synchronize_session=False)
        Thread.query.filter_by(id=thread_id).delete(synchronize_session=False)
        # The row is gone after the bulk DELETE: detach the stale ORM instance so
        # the commit does not try to refresh it.
        db.session.expunge(thread)
        db.session.commit()

        from services.thread_service import invalidate_department_stats
        invalidate_department_stats()

        # ---- everything below is best effort: the delete is already durable ----
        try:
            for member_id in other_member_ids:
                notification_service.notify(
                    user_id=member_id,
                    title="Thread deleted",
                    body=f'The thread "{title}" has been deleted',
                    notification_type="thread_deleted",
                    related_type="thread",
                    related_id=thread_id,
                    actor_id=current_user.id,
                )
            db.session.commit()
        except Exception as notify_err:  # noqa: BLE001
            db.session.rollback()
            current_app.logger.warning(f"[THREAD_DELETE_NOTIFY_FAILED] {notify_err!r}")

        try:
            from services.websocket_threads import thread_ws_manager
            thread_ws_manager.broadcast_to_thread(thread_id, "thread_deleted", {
                "thread_id": thread_id,
                "title":     title,
            })
            # TH-02: the room outlives the thread unless it is closed.
            thread_ws_manager.revoke_thread_access(thread_id, None, reason="deleted")
        except Exception:  # noqa: BLE001
            pass

        try:
            from services.direct_message_service import destroy_attachment
            for ref in file_refs:
                destroy_attachment(ref)
        except Exception:  # noqa: BLE001
            pass

        return success_response("Thread deleted successfully")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Delete thread error: {str(e)}", exc_info=True)
        return error_response("Failed to delete thread")


# ============================================================================
# THREAD AVATAR UPLOAD
# NEW: Was missing. Frontend can call POST /threads/<id>/avatar to update avatar.
# ============================================================================

@threads_crud_bp.route("/threads/<int:thread_id>/avatar", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def upload_thread_avatar(current_user, thread_id):
    """Upload/replace thread avatar (creator only). Uses Cloudinary."""
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can update thread avatar", 403)

        if "file" not in request.files:
            return error_response("No file provided")

        file = request.files["file"]
        if not file.filename:
            return error_response("Empty filename")

        allowed_mime = {"image/jpeg", "image/png", "image/gif", "image/webp"}
        mime         = mimetypes.guess_type(file.filename)[0] or ""
        if mime not in allowed_mime:
            return error_response("Only image files allowed for avatar")

        file.seek(0, 2)
        if file.tell() > 5 * 1024 * 1024:
            return error_response("Avatar must be under 5 MB")
        file.seek(0)

        if not cloudinary_storage:
            return error_response("Storage not configured", 503)

        # Document 3 §3: extension/mimetype-guess check above is cheap
        # early rejection only — re-encode from decoded pixel data so an
        # SVG/polyglot payload mislabeled as .jpg/.png can't reach
        # Cloudinary regardless of what the Content-Type header claims.
        from services.upload_validation_service import validate_and_normalize_image
        try:
            clean_file = validate_and_normalize_image(file)
        except ValidationError as e:
            return error_response(str(e))

        _unused_folder, filename = FilenameService.get_avatar_path(
            f"thread_{thread_id}", file.filename
        )
        folder = "threads/avatars"

        result = cloudinary_storage.upload_file(
            file=clean_file, folder=folder, filename=filename, resource_type="image"
        )
        if not result["success"]:
            return error_response("Avatar upload failed")

        previous_avatar = thread.avatar
        thread.avatar   = result["url"]
        db.session.commit()

        # TH-24: the replaced avatar would otherwise stay in storage forever.
        if previous_avatar and previous_avatar != result["url"]:
            from services.thread_uploads import delete_stored_file
            delete_stored_file(previous_avatar)

        # Issue 6: Broadcast avatar change to all member personal rooms
        try:
            from services.websocket_threads import thread_ws_manager
            avatar_payload = {
                "thread_id":         thread_id,
                "changes":           ["avatar"],
                "avatar":            thread.avatar,
                "title":             None,
                "description":       None,
                "tags":              None,
                "max_members":       None,
                "requires_approval": None,
            }
            memberships = ThreadMember.query.filter_by(thread_id=thread_id).all()
            # One delivery per member (personal room). The extra room broadcast
            # delivered the same event twice to members viewing the thread.
            for m in memberships:
                thread_ws_manager.notify_user(m.student_id, "thread_updated", avatar_payload)
        except Exception as ws_err:
            current_app.logger.warning(
                f"[AVATAR_UPLOAD_WS_FAILED] thread_id={thread_id} error={ws_err!r}"
            )

        return jsonify({
            "status": "success",
            "data": {"avatar_url": result["url"]}
        })

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Thread avatar upload error: {e}")
        return error_response("Failed to upload avatar")


# ============================================================================
# THREAD CHAT / MESSAGES
# ============================================================================

@threads_crud_bp.route("/threads/<int:thread_id>/stats", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_thread_stats(current_user, thread_id):
    """Get thread statistics (members only)."""
    try:
        membership = ThreadMember.query.filter_by(
            thread_id=thread_id, student_id=current_user.id
        ).first()
        if not membership:
            return error_response("You must be a member to view stats", 403)

        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        members      = ThreadMember.query.filter_by(thread_id=thread_id).all()
        members_stats = []
        users_by_id = {u.id: u for u in User.query.filter(
            User.id.in_([m.student_id for m in members])).all()} if members else {}
        for member in members:
            user = users_by_id.get(member.student_id)
            if user:
                members_stats.append({
                    "user": {
                        "id":       user.id,
                        "username": user.username,
                        "name":     user.name,
                        "avatar":   user.avatar
                    },
                    "role":          member.role,
                    "messages_sent": member.messages_sent,
                    "joined_at":     member.joined_at.isoformat()
                })

        members_stats.sort(key=lambda x: x["messages_sent"], reverse=True)
        thread_age          = (datetime.datetime.utcnow() - thread.created_at).days
        avg_messages_per_day = thread.message_count / max(thread_age, 1)

        return jsonify({
            "status": "success",
            "data": {
                "thread": {
                    "id":         thread.id,
                    "title":      thread.title,
                    "created_at": thread.created_at.isoformat(),
                    "age_days":   thread_age
                },
                "stats": {
                    "total_members":       thread.member_count,
                    "total_messages":      thread.message_count,
                    "avg_messages_per_day":round(avg_messages_per_day, 2),
                    "last_activity":       thread.last_activity.isoformat()
                },
                "members":     members_stats,
                "most_active": members_stats[0] if members_stats else None
            }
        })

    except Exception as e:
        current_app.logger.error(f"Get thread stats error: {str(e)}")
        return error_response("Failed to load stats")


# ============================================================================
# THREAD SETTINGS
# ============================================================================

@threads_crud_bp.route("/threads/<int:thread_id>/settings", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_thread_settings(current_user, thread_id):
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can view settings", 403)

        return jsonify({
            "status": "success",
            "data": {
                "settings": {
                    "is_open":           thread.is_open,
                    "max_members":       thread.max_members,
                    "requires_approval": thread.requires_approval,
                    "current_members":   thread.member_count
                }
            }
        })

    except Exception as e:
        current_app.logger.error(f"Get thread settings error: {str(e)}")
        return error_response("Failed to load settings")


@threads_crud_bp.route("/threads/<int:thread_id>/settings", methods=["PATCH"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def update_thread_settings(current_user, thread_id):
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can update settings", 403)

        from services.thread_service import ThreadValidationError, coerce_max_members

        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error_response("Request body must be a JSON object")
        changes = []

        if "requires_approval" in data:
            if not isinstance(data["requires_approval"], bool):
                return error_response("requires_approval must be true or false")
            thread.requires_approval = data["requires_approval"]
            changes.append("requires_approval")

        if "max_members" in data:
            try:
                new_max = coerce_max_members(data["max_members"])
            except ThreadValidationError as e:
                db.session.rollback()
                return error_response(str(e), e.status)
            if not _set_max_members(thread_id, new_max):
                db.session.rollback()
                return error_response("Invalid max_members value")
            changes.append("max_members")

        if changes:
            db.session.commit()
            return success_response("Settings updated", data={"changes": changes})
        return success_response("No changes made")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Update settings error: {str(e)}")
        return error_response("Failed to update settings")


# ============================================================================
# OPEN THREADS
# ============================================================================
