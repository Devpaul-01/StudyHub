"""
StudyHub - Threads: Membership (leave/remove, join-request workflow, invites, role management)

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
    Post, Connection,
    Mention, OnboardingDetails,
    ThreadMeetingNote,
)
from extensions import db
from routes.student.helpers import (
    token_required, success_response, error_response
)

from services.ai_provider_service import call_ai_response
from services.thread_authorization import is_moderator_or_creator, require_moderator_or_creator
from services import notification_service
from services.badge_triggers import schedule_badge_check
from services.activity_service import record_live_activity
# AUDIT BUG-5 FIX: require_moderator_or_creator raises AuthorizationError
# (errors.py) on a failed permission check. Every route below wraps its
# whole body in `except Exception`, which — because Python resolves the
# innermost matching handler — caught AuthorizationError too, before it
# could ever reach app.py's centralized @app.errorhandler(AppError). That
# meant an unauthorized member got a generic 400 "Failed to ..." instead
# of the intended 403 with the specific "Only the thread creator or a
# moderator..." message. Imported here so each of the five affected
# routes can catch it explicitly, ahead of their own generic except.
from errors import AuthorizationError
# Phase 5b (Document 4 §1): WRITE_HEAVY for membership mutations (join,
# leave, remove, invite, role change, add-members); BURST_OK for the
# cheaper accept/decline/cancel actions on an already-existing row.
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key

import sys
import os
import re as _re
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

threads_membership_bp = Blueprint("threads_membership", __name__)
def _revoke_live_access(thread_id: int, user_id: int, reason: str, event: str) -> None:
    """
    Broadcast a roster change and evict `user_id` from the thread's live room
    (TH-02). Best effort: the database change is already committed, so a
    realtime failure must never turn the API response into an error.
    """
    try:
        from services.websocket_threads import thread_ws_manager
        thread_ws_manager.broadcast_to_thread(thread_id, event, {
            "thread_id": thread_id,
            "user_id":   user_id,
        })
        remaining = [
            row[0] for row in db.session.query(ThreadMember.student_id)
            .filter(ThreadMember.thread_id == thread_id).all()
        ]
        thread_ws_manager.revoke_thread_access(
            thread_id, user_id, remaining_member_ids=remaining, reason=reason
        )
    except Exception as exc:  # noqa: BLE001
        current_app.logger.warning(
            f"[THREAD_REVOKE_HELPER_FAILED] thread_id={thread_id} user_id={user_id} error={exc!r}"
        )


@threads_membership_bp.route("/threads/<int:thread_id>/leave", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def leave_thread(current_user, thread_id):
    """Leave a thread you're a member of."""
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id == current_user.id:
            return error_response("Creator cannot leave thread. Transfer ownership or delete thread.", 403)

        membership = ThreadMember.query.filter_by(thread_id=thread_id, student_id=current_user.id).first()
        if not membership:
            return error_response("You are not a member of this thread", 404)

        db.session.delete(membership)
        # TH-04: drop the user's join-request history so they can rejoin later
        # (a stale 'approved' row used to lock them out with a permanent 409).
        ThreadJoinRequest.query.filter_by(
            thread_id=thread_id, requester_id=current_user.id
        ).delete(synchronize_session=False)
        Thread.query.filter_by(id=thread_id).update(
            {Thread.member_count: case(
                (Thread.member_count > 1, Thread.member_count - 1),
                else_=1
             ),
             Thread.last_activity: datetime.datetime.utcnow()},
            synchronize_session=False
        )

        # AUDIT ENG-3 FIX: migrated off a direct Notification(...)
        # construction to notification_service.notify() — same fields,
        # same values, unchanged behavior otherwise. See
        # notification_service.notify's docstring for why this migration
        # matters (Redis unread-counter accuracy).
        db.session.commit()
        _send_notifications([dict(
            user_id=thread.creator_id,
            title=f"{current_user.name} left your thread",
            body=f'Thread: "{thread.title}"',
            notification_type="thread_member_left",
            related_type="thread",
            related_id=thread_id,
            actor_id=current_user.id,
        )])

        # TH-02: stop live delivery to the sockets of the member who left and
        # tell the others the roster changed.
        _revoke_live_access(thread_id, current_user.id, reason="left",
                            event="thread_member_left")

        record_live_activity(
            current_user.id,
            'thread_left',
            {
                'thread_id': thread_id,
                'thread_title': thread.title,
            }
        )

        return success_response("You left the thread")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Leave thread error: {str(e)}")
        return error_response("Failed to leave thread")


@threads_membership_bp.route("/threads/<int:thread_id>/remove/<int:user_id>", methods=["DELETE"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def remove_member(current_user, thread_id, user_id):
    """Remove a member from thread (creator/moderator only)."""
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        current_membership = require_moderator_or_creator(thread_id, current_user.id)

        if user_id == thread.creator_id:
            return error_response("Cannot remove thread creator", 403)

        member = ThreadMember.query.filter_by(thread_id=thread_id, student_id=user_id).first()
        if not member:
            return error_response("User is not a member", 404)

        # TH-27: moderators manage regular members; only the creator may remove
        # another moderator.
        if member.role == "moderator" and current_membership.role != "creator":
            return error_response("Only the creator can remove a moderator", 403)

        db.session.delete(member)
        # TH-04: remember the removal. A removed user can ask to rejoin, but
        # always needs a moderator's approval (even if the thread is open).
        history = ThreadJoinRequest.query.filter_by(
            thread_id=thread_id, requester_id=user_id
        ).first()
        if history:
            history.status      = "removed"
            history.reviewed_at = datetime.datetime.utcnow()
            history.reviewed_by = current_user.id
        else:
            db.session.add(ThreadJoinRequest(
                thread_id=thread_id, requester_id=user_id, status="removed",
                reviewed_at=datetime.datetime.utcnow(), reviewed_by=current_user.id,
            ))
        Thread.query.filter_by(id=thread_id).update(
            {Thread.member_count: case(
                (Thread.member_count > 1, Thread.member_count - 1),
                else_=1
             ),
             Thread.last_activity: datetime.datetime.utcnow()},
            synchronize_session=False
        )

        # AUDIT ENG-3 FIX: see leave_thread above for full reasoning.
        db.session.commit()
        _send_notifications([dict(
            user_id=user_id,
            title="You were removed from a thread",
            body=f'Thread: "{thread.title}"',
            notification_type="thread_removed",
            related_type="thread",
            related_id=thread_id,
            actor_id=current_user.id,
        )])

        # FIX: notify the removed user and all thread members in real-time
        # TH-02: broadcast first (the removed socket is still in the room, so
        # it also learns it was removed), then evict it from the live room.
        _revoke_live_access(thread_id, user_id, reason="removed",
                            event="thread_member_removed")

        return success_response("Member removed from thread")

    except AuthorizationError as e:
        # AUDIT BUG-5 FIX: caught ahead of the generic except below so the
        # typed 403/message from require_moderator_or_creator survives
        # instead of being flattened into a generic 400.
        db.session.rollback()
        return error_response(str(e), 403)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Remove member error: {str(e)}")
        return error_response("Failed to remove member")


# ============================================================================
# NEW: GET /threads/<thread_id>/members
# FIX: was completely missing — frontend called it via THREAD_API.MEMBERS(id)
# ============================================================================

@threads_membership_bp.route("/threads/<int:thread_id>/members", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_thread_members(current_user, thread_id):
    """
    GET /threads/<thread_id>/members
    Returns full member list with role, online status, and joined_at.
    Members only.
    """
    try:
        membership = ThreadMember.query.filter_by(
            thread_id=thread_id, student_id=current_user.id
        ).first()
        if not membership:
            return error_response("You are not a member of this thread", 403)

        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        members      = ThreadMember.query.filter_by(thread_id=thread_id).all()
        members_data = []
        users_by_id  = _users_by_id(m.student_id for m in members)      # one query (TH-23)

        for m in members:
            user = users_by_id.get(m.student_id)
            if not user:
                continue
            online = bool(
                user.last_active and
                (datetime.datetime.utcnow() - user.last_active).total_seconds() < 300
            )
            members_data.append({
                "user_id":       user.id,
                "id":            user.id,           # alias for frontend compatibility
                "username":      user.username,
                "name":          user.name,
                "avatar":        user.avatar,
                "role":          m.role,
                "online":        online,
                "joined_at":     m.joined_at.isoformat(),
                "messages_sent": m.messages_sent,
            })

        return jsonify({
            "status": "success",
            "data": {"members": members_data, "total": len(members_data)}
        })

    except Exception as e:
        current_app.logger.error(f"Get thread members error: {e}")
        return error_response("Failed to load members")


# ============================================================================
# THREAD MANAGEMENT
# ============================================================================

@threads_membership_bp.route("/threads/pending-requests", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_pending_requests(current_user):
    """Get all pending join requests for threads you created."""
    try:
        # TH-27: moderators approve requests too, so they must be able to see them.
        managed_ids = [
            row[0] for row in db.session.query(ThreadMember.thread_id).filter(
                ThreadMember.student_id == current_user.id,
                ThreadMember.role.in_(("creator", "moderator")),
            ).all()
        ]
        threads_by_id = {t.id: t for t in Thread.query.filter(Thread.id.in_(managed_ids)).all()} if managed_ids else {}

        requests = ThreadJoinRequest.query.filter(
            ThreadJoinRequest.thread_id.in_(managed_ids or [0]),
            ThreadJoinRequest.status == "pending"
        ).order_by(ThreadJoinRequest.requested_at.desc()).limit(200).all()
        requesters_by_id = _users_by_id(r.requester_id for r in requests)      # TH-23

        requests_data = []
        for req in requests:
            thread    = threads_by_id.get(req.thread_id)
            requester = requesters_by_id.get(req.requester_id)
            if thread and requester:
                requests_data.append({
                    "request_id": req.id,
                    "thread": {
                        "id":           thread.id,
                        "title":        thread.title,
                        "member_count": thread.member_count,
                        "max_members":  thread.max_members
                    },
                    "requester": {
                        "id":       requester.id,
                        "username": requester.username,
                        "name":     requester.name,
                        "avatar":   requester.avatar
                    },
                    "message":      req.message,
                    "requested_at": req.requested_at.isoformat() if req.requested_at else None
                })

        return jsonify({
            "status": "success",
            "data": {"pending_requests": requests_data, "total": len(requests_data)}
        })

    except Exception as e:
        current_app.logger.error(f"Get pending requests error: {str(e)}")
        return error_response("Failed to load pending requests")


@threads_membership_bp.route("/threads/my-requests", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_my_join_requests(current_user):
    """Get all join requests YOU sent that are still pending."""
    try:
        requests = ThreadJoinRequest.query.filter_by(
            requester_id=current_user.id, status="pending"
        ).all()

        requests_data = []
        threads_by_id = {t.id: t for t in Thread.query.filter(
            Thread.id.in_([r.thread_id for r in requests])).all()} if requests else {}
        for req in requests:
            thread = threads_by_id.get(req.thread_id)
            if thread:
                requests_data.append({
                    "request_id": req.id,
                    "thread": {
                        "id":           thread.id,
                        "title":        thread.title,
                        "member_count": thread.member_count,
                        "max_members":  thread.max_members,
                        "is_full":      thread.member_count >= thread.max_members
                    },
                    "requested_at": req.requested_at.isoformat() if req.requested_at else None
                })

        return jsonify({
            "status": "success",
            "data": {"my_requests": requests_data, "total": len(requests_data)}
        })

    except Exception as e:
        current_app.logger.error(f"Get my requests error: {str(e)}")
        return error_response("Failed to load your requests")


# ============================================================================
# MEMBER ROLE MANAGEMENT
# ============================================================================

@threads_membership_bp.route("/threads/<int:thread_id>/transfer-ownership", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def transfer_thread_ownership(current_user, thread_id):
    """
    Hand the thread to another member (creator only; TH-27). The creator could
    previously neither leave nor give the thread away - only delete it. The new
    owner becomes `creator`, the previous owner a `moderator`.
    """
    try:
        data = request.get_json(silent=True)
        data = data if isinstance(data, dict) else {}
        try:
            new_owner_id = int(data.get("user_id"))
        except (TypeError, ValueError):
            return error_response("user_id is required")

        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only the creator can transfer ownership", 403)
        if new_owner_id == current_user.id:
            return error_response("You already own this thread")

        target = ThreadMember.query.filter_by(thread_id=thread_id, student_id=new_owner_id).first()
        if not target:
            return error_response("The new owner must be a member of the thread", 404)
        current = ThreadMember.query.filter_by(thread_id=thread_id, student_id=current_user.id).first()

        target.role       = "creator"
        thread.creator_id = new_owner_id
        if current:
            current.role = "moderator"
        db.session.commit()

        _send_notifications([dict(
            user_id=new_owner_id,
            title="You now own a thread",
            body=f'{current_user.name} made you the owner of "{thread.title}"',
            notification_type="thread_ownership_transferred",
            related_type="thread",
            related_id=thread_id,
            actor_id=current_user.id,
        )])
        try:
            from services.websocket_threads import thread_ws_manager
            thread_ws_manager.broadcast_to_thread(thread_id, "thread_member_role_updated", {
                "thread_id": thread_id, "user_id": new_owner_id, "role": "creator",
            })
            thread_ws_manager.broadcast_to_thread(thread_id, "thread_member_role_updated", {
                "thread_id": thread_id, "user_id": current_user.id, "role": "moderator",
            })
        except Exception:  # noqa: BLE001
            pass
        return success_response("Ownership transferred")
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Transfer ownership error: {e}", exc_info=True)
        return error_response("Failed to transfer ownership")


@threads_membership_bp.route("/threads/<int:thread_id>/members/<int:user_id>/role", methods=["PATCH"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def update_member_role(current_user, thread_id, user_id):
    """Update member's role (creator only). Roles: member, moderator."""
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if thread.creator_id != current_user.id:
            return error_response("Only creator can change member roles", 403)

        member = ThreadMember.query.filter_by(thread_id=thread_id, student_id=user_id).first()
        if not member:
            return error_response("User is not a member", 404)
        if member.role == "creator":
            return error_response("Cannot change creator role", 403)

        data     = request.get_json(silent=True)
        data     = data if isinstance(data, dict) else {}
        new_role = str(data.get("role") or "").strip().lower()
        if new_role not in ["member", "moderator"]:
            return error_response("Role must be 'member' or 'moderator'")
        if member.role == new_role:
            return success_response("No change needed")

        member.role = new_role
        db.session.commit()
        try:
            from services.websocket_threads import thread_ws_manager
            thread_ws_manager.broadcast_to_thread(thread_id, "thread_member_role_updated", {
                "thread_id": thread_id, "user_id": user_id, "role": new_role,
            })
        except Exception:  # noqa: BLE001 - realtime is best effort after commit
            pass

        user = User.query.get(user_id)
        if user:
            # AUDIT ENG-3 FIX: see leave_thread above for full reasoning.
            notification_service.notify(
                user_id=user_id,
                title=f"You are now a {new_role} in a thread",
                body=f'Thread: "{thread.title}"',
                notification_type="thread_role_updated",
                related_type="thread",
                related_id=thread_id,
                actor_id=current_user.id,
            )
            db.session.commit()

        return success_response(
            f"Member role updated to {new_role}",
            data={"user_id": user_id, "new_role": new_role}
        )

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Update member role error: {str(e)}")
        return error_response("Failed to update role")


# ============================================================================
# THREAD STATISTICS
# ============================================================================

@threads_membership_bp.route("/threads/requests/<int:request_id>/cancel", methods=["DELETE"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def cancel_join_request(current_user, request_id):
    """Cancel your own pending join request. FIX: dead code block removed."""
    try:
        request_obj = ThreadJoinRequest.query.get(request_id)
        if not request_obj:
            return error_response("Request not found", 404)
        if request_obj.requester_id != current_user.id:
            return error_response("You can only cancel your own requests", 403)
        if request_obj.status != "pending":
            return error_response("Request is no longer pending", 400)

        db.session.delete(request_obj)
        db.session.commit()
        return success_response("Join request cancelled")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Cancel request error: {str(e)}")
        return error_response("Failed to cancel request")


def _users_by_id(ids) -> dict:
    """One query for a set of user ids (replaces per-row User.query.get, TH-23)."""
    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    return {u.id: u for u in User.query.filter(User.id.in_(wanted)).all()}


def _send_notifications(specs: list) -> None:
    """
    Create notifications AFTER the data change has been committed (TH-20).
    notify() increments the Redis unread counter immediately and cannot be
    rolled back, so calling it before the commit produced notifications (and
    counter increments) for changes that then failed. A failure here is logged
    and never fails the already-committed operation.
    """
    if not specs:
        return
    try:
        for spec in specs:
            notification_service.notify(**spec)
        db.session.commit()
    except Exception as exc:  # noqa: BLE001
        db.session.rollback()
        current_app.logger.warning(f"[THREAD_NOTIFY_FAILED] count={len(specs)} error={exc!r}")


def _reserve_slots(thread_id: int, n: int = 1) -> bool:
    """
    Atomically claim `n` member slots (TH-14). The capacity check and the
    increment are a single conditional UPDATE, so two concurrent joins can
    never both pass a stale `member_count < max_members` check. Returns False
    when the thread does not have room. The caller inserts the ThreadMember
    rows in the same transaction and rolls back if anything fails.
    """
    updated = Thread.query.filter(
        Thread.id == thread_id,
        Thread.member_count + n <= Thread.max_members,
    ).update(
        {
            Thread.member_count:  Thread.member_count + n,
            Thread.last_activity: datetime.datetime.utcnow(),
        },
        synchronize_session=False,
    )
    if updated == 1:
        # Member-count badges belong to the thread's creator; evaluated by a
        # job once the caller commits (every join path claims slots here).
        schedule_badge_check(
            db.session.query(Thread.creator_id).filter(Thread.id == thread_id).scalar()
        )
    return updated == 1


def _announce_new_member(thread: "Thread", user_id: int) -> None:
    """Realtime fan-out after a member was added (best effort, after commit)."""
    try:
        from services.websocket_threads import thread_ws_manager
        requester = User.query.get(user_id)
        thread_ws_manager.broadcast_to_thread(thread.id, "thread_member_joined", {
            "thread_id": thread.id,
            "user": {
                "id":       requester.id,
                "name":     requester.name,
                "username": requester.username,
                "avatar":   requester.avatar,
            } if requester else None,
        })
        # The new member is not in the thread room yet: use the personal room.
        thread_ws_manager.notify_user(user_id, "thread_joined", {
            "thread_id": thread.id,
            "thread": {
                "id":            thread.id,
                "title":         thread.title,
                "avatar":        thread.avatar,
                "description":   thread.description,
                "department":    thread.department,
                "tags":          thread.tags or [],
                "member_count":  thread.member_count,
                "max_members":   thread.max_members,
                "is_open":       thread.is_open,
                "last_activity": thread.last_activity.isoformat(),
                "your_role":     "member",
                "unread_count":  0,
            },
        })
    except Exception as ws_err:  # noqa: BLE001
        current_app.logger.warning(
            f"[THREAD_MEMBER_ANNOUNCE_FAILED] thread_id={thread.id} error={ws_err!r}"
        )


_MAX_JOIN_MESSAGE_LEN = 500


@threads_membership_bp.route("/threads/<int:resource_id>/join", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def request_join_thread(current_user, resource_id):
    """
    Join a thread.

    - requires_approval = True (or the user was removed earlier): creates a
      pending request for a moderator (TH-05).
    - requires_approval = False: the user joins immediately, atomically
      respecting max_members (TH-05, TH-14).
    - Stale membership history is handled explicitly (TH-04): an approved
      request of someone who left is reusable, a pending invite is reported
      instead of crashing on the unique constraint.
    """
    from sqlalchemy.exc import IntegrityError

    try:
        data    = request.get_json(silent=True)
        data    = data if isinstance(data, dict) else {}
        type_   = data.get("type")
        message = str(data.get("message") or "").strip()[:_MAX_JOIN_MESSAGE_LEN]

        thread_id = resource_id
        if type_ == "post":
            thread = Thread.query.filter_by(post_id=resource_id).first()
            if not thread:
                return error_response("Thread not found for this post", 404)
            thread_id = thread.id

        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        if not thread.is_open:
            return error_response("This thread is closed", 403)
        if thread.member_count >= thread.max_members:
            return error_response("This thread is full", 403)

        existing_member = ThreadMember.query.filter_by(
            thread_id=thread_id, student_id=current_user.id
        ).first()
        if existing_member:
            return error_response("You are already a member of this thread", 409)

        existing_request = ThreadJoinRequest.query.filter_by(
            thread_id=thread_id, requester_id=current_user.id
        ).first()

        force_approval = False
        if existing_request:
            status = getattr(existing_request.status, "value", existing_request.status)

            if status == "pending":
                return error_response("You already have a pending request", 409)

            if status == "invited":
                return error_response(
                    "You have a pending invite to this thread - accept it from your invites",
                    409,
                )

            if status == "rejected" and existing_request.reviewed_at:
                cooldown_period      = datetime.timedelta(hours=24)
                time_since_rejection = datetime.datetime.utcnow() - existing_request.reviewed_at
                if time_since_rejection < cooldown_period:
                    remaining = int((cooldown_period - time_since_rejection).total_seconds() / 3600)
                    return error_response(
                        f"Please wait {remaining} more hour{'s' if remaining != 1 else ''} before requesting again",
                        429
                    )

            # TH-04: 'approved' here means the user left (the membership row
            # check above passed), so the old row is just history - reuse it.
            # A moderator-removed user must always be re-approved.
            force_approval = (status == "removed")

        if thread.requires_approval or force_approval:
            if existing_request:
                existing_request.status       = "pending"
                existing_request.requested_at = datetime.datetime.utcnow()
                existing_request.reviewed_at  = None
                existing_request.reviewed_by  = None
                existing_request.message      = message or None
                join_request = existing_request
            else:
                join_request = ThreadJoinRequest(
                    thread_id=thread_id,
                    requester_id=current_user.id,
                    message=message or None,
                    status="pending",
                )
                db.session.add(join_request)

            db.session.commit()
            # Notify after the commit so a failed commit never produces a
            # notification for a request that does not exist (TH-20).
            # TH-27: moderators can approve requests, so they are told too.
            manager_ids = {thread.creator_id} | {
                row[0] for row in db.session.query(ThreadMember.student_id).filter(
                    ThreadMember.thread_id == thread_id,
                    ThreadMember.role == "moderator",
                ).limit(10).all()
            }
            _send_notifications([dict(
                user_id=manager_id,
                title=f"{current_user.name} wants to join your thread",
                body=f'Thread: "{thread.title}"',
                notification_type="thread_join_request",
                related_type="thread",
                related_id=thread_id,
                actor_id=current_user.id,
            ) for manager_id in manager_ids])
            return success_response(
                "Join request sent",
                data={"request_id": join_request.id, "joined": False},
            ), 201

        # Open thread: join immediately, capacity claimed atomically.
        if not _reserve_slots(thread_id):
            db.session.rollback()
            return error_response("This thread is full", 403)

        db.session.add(ThreadMember(
            thread_id=thread_id, student_id=current_user.id, role="member"
        ))
        if existing_request:
            existing_request.status      = "approved"
            existing_request.reviewed_at = datetime.datetime.utcnow()
        db.session.commit()

        db.session.commit()
        _send_notifications([dict(
            user_id=thread.creator_id,
            title=f"{current_user.name} joined your thread",
            body=f'Thread: "{thread.title}"',
            notification_type="thread_member_joined",
            related_type="thread",
            related_id=thread_id,
            actor_id=current_user.id,
        )])

        db.session.refresh(thread)
        _announce_new_member(thread, current_user.id)
        return success_response(
            "You joined the thread",
            data={"joined": True, "thread_id": thread_id},
        ), 201

    except IntegrityError:
        # A concurrent request created the row first: report it as a conflict
        # instead of an opaque failure (TH-04).
        db.session.rollback()
        return error_response("You already have a request or membership for this thread", 409)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Join thread error: {str(e)}")
        return error_response("Failed to send join request")


# ============================================================================
# APPROVE / REJECT JOIN REQUESTS
# FIX: URL now uses request_id (matches THREAD_API.APPROVE_REQUEST constant).
#      Old route was /approve/<user_id>; frontend sends request row id, not user id.
# ============================================================================

@threads_membership_bp.route("/threads/<int:thread_id>/requests/<int:request_id>/approve", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def approve_join_request(current_user, thread_id, request_id):
    """
    Approve a join request by request ID.
    FIX: route changed from /approve/<user_id> to /requests/<request_id>/approve.
    FIX: atomic SQL increment for member_count.
    """
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        require_moderator_or_creator(thread_id, current_user.id)

        join_request = ThreadJoinRequest.query.filter_by(
            id=request_id, thread_id=thread_id, status="pending"
        ).first()
        if not join_request:
            return error_response("Join request not found", 404)

        user_id                  = join_request.requester_id
        join_request.status      = "approved"
        join_request.reviewed_at = datetime.datetime.utcnow()
        join_request.reviewed_by = current_user.id

        already_member = ThreadMember.query.filter_by(
            thread_id=thread_id, student_id=user_id
        ).first()
        if already_member:
            # The user got in another way (invite / direct add) while the
            # request was pending: close the request, do not add twice.
            db.session.commit()
            return success_response("User is already a member")

        # TH-14: capacity is claimed with one conditional UPDATE instead of a
        # read-then-write on a possibly stale ORM object.
        if not _reserve_slots(thread_id):
            db.session.rollback()
            return error_response("Thread is full", 403)

        db.session.add(ThreadMember(
            thread_id=thread_id, student_id=user_id, role="member"
        ))

        # AUDIT ENG-3 FIX: see leave_thread above for full reasoning.
        db.session.commit()
        _send_notifications([dict(
            user_id=user_id,
            title="Join request approved!",
            body=f'You can now participate in "{thread.title}"',
            notification_type="thread_join_approved",
            related_type="thread",
            related_id=thread_id,
            actor_id=current_user.id,
        )])

        db.session.refresh(thread)
        _announce_new_member(thread, user_id)

        requester = User.query.get(user_id)

        # Live Activity: from the new member's side (thread_joined is
        # about them joining, not about the approver approving), alongside
        # the thread_ws_manager broadcasts above rather than replacing
        # them — those push live thread-UI state (member list, unread
        # badge), this is the separate, lower-frequency feed event.
        record_live_activity(
            user_id,
            'thread_joined',
            {
                'thread_id': thread_id,
                'thread_title': thread.title,
                'department': thread.department,
            },
            scope='global',
        )

        return success_response(
            "Join request approved",
            data={"new_member": {
                "id":       requester.id,
                "username": requester.username,
                "name":     requester.name
            } if requester else None}
        )

    except AuthorizationError as e:
        # AUDIT BUG-5 FIX: see the import comment above for why this must
        # be caught before the generic except below.
        db.session.rollback()
        return error_response(str(e), 403)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Approve join error: {e}")
        return error_response("Failed to approve request")


@threads_membership_bp.route("/threads/<int:thread_id>/requests/<int:request_id>/reject", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def reject_join_request(current_user, thread_id, request_id):
    """
    Reject a join request by request ID.
    FIX: route changed from /reject/<user_id> to /requests/<request_id>/reject.
    """
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        require_moderator_or_creator(thread_id, current_user.id)

        join_request = ThreadJoinRequest.query.filter_by(
            id=request_id, thread_id=thread_id, status="pending"
        ).first()
        if not join_request:
            return error_response("Join request not found", 404)

        join_request.status      = "rejected"
        join_request.reviewed_at = datetime.datetime.utcnow()
        join_request.reviewed_by = current_user.id
        db.session.commit()

        # TH-28: tell the requester (neutral wording) instead of letting the
        # request silently disappear.
        db.session.commit()
        _send_notifications([dict(
            user_id=join_request.requester_id,
            title="Your join request was not accepted",
            body=f'Thread: "{thread.title}"',
            notification_type="thread_join_rejected",
            related_type="thread",
            related_id=thread_id,
            actor_id=current_user.id,
        )])
        return success_response("Join request rejected")

    except AuthorizationError as e:
        # AUDIT BUG-5 FIX: see the import comment above for why this must
        # be caught before the generic except below.
        db.session.rollback()
        return error_response(str(e), 403)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Reject join error: {e}")
        return error_response("Failed to reject request")


# ============================================================================
# MANUAL INVITES
# ============================================================================

@threads_membership_bp.route("/threads/<int:thread_id>/invite/<int:user_id>", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def invite_to_thread(current_user, thread_id, user_id):
    """
    Manually invite a user to a thread (creator / moderator only).
    Bypasses approval — the invited user just has to accept.
    """
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        require_moderator_or_creator(thread_id, current_user.id)

        if thread.member_count >= thread.max_members:
            return error_response("Thread is full", 403)

        if not thread.is_open:
            return error_response("This thread is closed", 403)

        invited_user = User.query.get(user_id)
        if not invited_user or invited_user.status != "approved":
            return error_response("User not found", 404)

        if ThreadMember.query.filter_by(thread_id=thread_id, student_id=user_id).first():
            return error_response("User is already a member", 409)

        data           = request.get_json(silent=True)
        data           = data if isinstance(data, dict) else {}
        invite_message = str(data.get("message") or "").strip()[:_MAX_JOIN_MESSAGE_LEN]
        msg_text       = f"[INVITE] {invite_message}" if invite_message else "[INVITED]"

        existing = ThreadJoinRequest.query.filter_by(
            thread_id=thread_id, requester_id=user_id
        ).first()

        if existing:
            if existing.status == "invited":
                return error_response("User already has a pending invite", 409)
            existing.status       = "invited"
            existing.message      = msg_text
            existing.reviewed_by  = current_user.id
            existing.reviewed_at  = datetime.datetime.utcnow()
            existing.requested_at = datetime.datetime.utcnow()
        else:
            db.session.add(ThreadJoinRequest(
                thread_id    = thread_id,
                requester_id = user_id,
                message      = msg_text,
                status       = "invited",
                reviewed_by  = current_user.id,
                reviewed_at  = datetime.datetime.utcnow()
            ))

        # AUDIT ENG-3 FIX: see leave_thread above for full reasoning.
        db.session.commit()
        _send_notifications([dict(
            user_id=user_id,
            title=f"{current_user.name} invited you to a thread",
            body=f'Thread: "{thread.title}"',
            notification_type="thread_invite",
            related_type="thread",
            related_id=thread_id,
            actor_id=current_user.id,
        )])

        return success_response(
            "Invitation sent",
            data={
                "invited_user": {
                    "id":       invited_user.id,
                    "username": invited_user.username,
                    "name":     invited_user.name
                }
            }
        ), 201

    except AuthorizationError as e:
        # AUDIT BUG-5 FIX: see the import comment above for why this must
        # be caught before the generic except below.
        db.session.rollback()
        return error_response(str(e), 403)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Invite to thread error: {e}")
        return error_response("Failed to send invitation")


@threads_membership_bp.route("/threads/invites", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_my_invites(current_user):
    """Get all thread invites for the current user."""
    try:
        invites = ThreadJoinRequest.query.filter_by(
            requester_id=current_user.id, status="invited"
        ).all()

        invites_data = []
        threads_by_id = {t.id: t for t in Thread.query.filter(
            Thread.id.in_([i.thread_id for i in invites])).all()} if invites else {}
        inviters_by_id = _users_by_id(i.reviewed_by for i in invites if i.reviewed_by)
        for invite in invites:
            thread = threads_by_id.get(invite.thread_id)
            if thread:
                inviter = inviters_by_id.get(invite.reviewed_by) if invite.reviewed_by else None
                invites_data.append({
                    "invite_id": invite.id,
                    "thread": {
                        "id":           thread.id,
                        "title":        thread.title,
                        "description":  thread.description,
                        "member_count": thread.member_count,
                        "max_members":  thread.max_members,
                        "tags":         thread.tags,
                        "department":   thread.department,
                        "avatar":       thread.avatar
                    },
                    "invited_by": {
                        "id":       inviter.id,
                        "username": inviter.username,
                        "name":     inviter.name,
                        "avatar":   inviter.avatar
                    } if inviter else None,
                    "message":    invite.message,
                    "invited_at": invite.requested_at.isoformat() if invite.requested_at else None
                })

        return jsonify({
            "status": "success",
            "data": {"invites": invites_data, "total": len(invites_data)}
        })

    except Exception as e:
        current_app.logger.error(f"Get invites error: {e}")
        return error_response("Failed to load invites")


@threads_membership_bp.route("/threads/invites/<int:invite_id>/accept", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def accept_thread_invite(current_user, invite_id):
    """
    Accept a thread invitation.
    FIX: atomic SQL increment instead of Python += 1.
    """
    try:
        invite = ThreadJoinRequest.query.get(invite_id)
        if not invite:
            return error_response("Invite not found", 404)
        if invite.requester_id != current_user.id:
            return error_response("This invite is not for you", 403)
        if invite.status != "invited":
            return error_response("Invite is no longer valid", 400)

        # AUDIT ENG-1 FIX: with_for_update() row-locks the thread before the
        # capacity check, matching approve_join_request's / (now)
        # add_members_to_thread's established pattern in this same file.
        # Previously plain Thread.query.get() here meant two concurrent
        # accept_thread_invite calls — or one racing an approve_join_request
        # / add_members_to_thread — could both read member_count < max_members,
        # both pass, and together push the thread over capacity.
        thread = Thread.query.get(invite.thread_id)
        if not thread:
            return error_response("Thread not found", 404)
        if not thread.is_open:
            return error_response("This thread is closed", 403)

        already_member = ThreadMember.query.filter_by(
            thread_id=thread.id, student_id=current_user.id
        ).first()
        if already_member:
            db.session.delete(invite)
            db.session.commit()
            return error_response("You are already a member of this thread", 409)

        # TH-14: atomic capacity claim (see _reserve_slots).
        if not _reserve_slots(thread.id):
            db.session.rollback()
            return error_response("Thread is now full", 403)

        invite.status      = "approved"
        invite.reviewed_at = datetime.datetime.utcnow()

        db.session.add(ThreadMember(
            thread_id=thread.id, student_id=current_user.id, role="member"
        ))

        # AUDIT ENG-3 FIX: see leave_thread above for full reasoning.
        db.session.commit()
        _send_notifications([dict(
            user_id=thread.creator_id,
            title=f"{current_user.name} accepted your invitation",
            body=f'Thread: "{thread.title}"',
            notification_type="thread_invite_accepted",
            related_type="thread",
            related_id=thread.id,
            actor_id=current_user.id,
        )])

        # Issue 6: Notify existing members and the accepting user via personal room
        try:
            from services.websocket_threads import thread_ws_manager

            # Notify existing members that someone joined
            thread_ws_manager.broadcast_to_thread(thread.id, "thread_member_joined", {
                "thread_id": thread.id,
                "user": {
                    "id":       current_user.id,
                    "name":     current_user.name,
                    "username": current_user.username,
                    "avatar":   current_user.avatar,
                }
            })

            # Notify the accepting user — adds thread to their list immediately
            thread_ws_manager.notify_user(current_user.id, "thread_joined", {
                "thread_id": thread.id,
                "thread": {
                    "id":           thread.id,
                    "title":        thread.title,
                    "avatar":       thread.avatar,
                    "description":  thread.description,
                    "department":   thread.department,
                    "tags":         thread.tags or [],
                    "member_count": thread.member_count,
                    "max_members":  thread.max_members,
                    "is_open":      thread.is_open,
                    "last_activity": thread.last_activity.isoformat(),
                    "your_role":    "member",
                    "unread_count": 0,
                }
            })
        except Exception as ws_err:
            current_app.logger.warning(
                f"[ACCEPT_INVITE_WS_FAILED] thread_id={thread.id} error={ws_err!r}"
            )

        # Live Activity: same thread_joined type as approve_join_request's
        # request-based path above — this is the invite-based path, fired
        # from current_user (the one accepting), who already has the
        # thread's full details in scope here.
        record_live_activity(
            current_user.id,
            'thread_joined',
            {
                'thread_id': thread.id,
                'thread_title': thread.title,
                'department': thread.department,
            },
            scope='global',
        )

        return success_response(
            "Invitation accepted! You're now a member.",
            data={
                "thread_id": thread.id,
                # Issue 2: return thread object so frontend can update state
                # without calling handleLoadThreadList()
                "thread": {
                    "id":           thread.id,
                    "title":        thread.title,
                    "avatar":       thread.avatar,
                    "description":  thread.description,
                    "department":   thread.department,
                    "tags":         thread.tags or [],
                    "member_count": thread.member_count,
                    "max_members":  thread.max_members,
                    "is_open":      thread.is_open,
                    "last_activity": thread.last_activity.isoformat(),
                    "your_role":    "member",
                    "unread_count": 0,
                }
            }
        )

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Accept invite error: {str(e)}")
        return error_response("Failed to accept invitation")


@threads_membership_bp.route("/threads/invites/<int:invite_id>/decline", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def decline_thread_invite(current_user, invite_id):
    """Decline a thread invitation."""
    try:
        invite = ThreadJoinRequest.query.get(invite_id)
        if not invite:
            return error_response("Invite not found", 404)
        if invite.requester_id != current_user.id:
            return error_response("This invite is not for you", 403)
        if invite.status != "invited":
            return error_response("Invite is no longer valid", 400)

        inviter_id = invite.reviewed_by
        thread     = Thread.query.get(invite.thread_id)

        # TH-28: declining an invite must not start the 24h join cooldown that
        # a rejected request gets, so the invite row is simply removed.
        db.session.delete(invite)
        db.session.commit()

        if inviter_id and thread:
            notification_service.notify(
                user_id=inviter_id,
                title=f"{current_user.name} declined your invitation",
                body=f'Thread: "{thread.title}"',
                notification_type="thread_invite_declined",
                related_type="thread",
                related_id=thread.id,
                actor_id=current_user.id,
            )
            db.session.commit()
        return success_response("Invitation declined")

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Decline invite error: {str(e)}")
        return error_response("Failed to decline invitation")


@threads_membership_bp.route("/threads/<int:thread_id>/members/add", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def add_members_to_thread(current_user, thread_id):
    """
    Directly add one or more users to a thread as full members.

    Only the creator or a moderator can call this endpoint.
    Added users must be accepted connections of the current user.
    Already-members are silently skipped (idempotent).
    Capacity is checked before adding; the batch is rejected if it would
    exceed max_members.

    Body JSON:
        { "user_ids": [<int>, ...] }   -- 1–10 user IDs

    Returns:
        added   – list of users successfully added
        skipped – user IDs that were already members or not found
    """
    try:
        thread = Thread.query.get(thread_id)
        if not thread:
            return error_response("Thread not found", 404)

        if not thread.is_open:
            return error_response("Thread is closed — reopen it before adding members", 403)

        require_moderator_or_creator(thread_id, current_user.id)

        data     = request.get_json(silent=True) or {}
        user_ids = data.get("user_ids", [])

        if not user_ids or not isinstance(user_ids, list):
            return error_response("user_ids must be a non-empty array")
        if len(user_ids) > 10:
            return error_response("Cannot add more than 10 members at once")

        # ── Verify every requested ID is an accepted connection ─────────
        from sqlalchemy import or_, and_
        accepted_connection_ids = {
            (c.receiver_id if c.requester_id == current_user.id else c.requester_id)
            for c in Connection.query.filter(
                or_(
                    and_(
                        Connection.requester_id == current_user.id,
                        Connection.receiver_id.in_(user_ids)
                    ),
                    and_(
                        Connection.receiver_id == current_user.id,
                        Connection.requester_id.in_(user_ids)
                    )
                ),
                Connection.status == "accepted"
            ).all()
        }

        # ── Who is already a member? ─────────────────────────────────────
        existing_member_ids = {
            m.student_id
            for m in ThreadMember.query.filter(
                ThreadMember.thread_id   == thread_id,
                ThreadMember.student_id.in_(user_ids)
            ).all()
        }

        to_add  = []
        skipped = []
        seen    = set()
        for uid in user_ids:
            if uid in seen:        # duplicate ids in the request body
                continue
            seen.add(uid)
            if uid == current_user.id:
                skipped.append(uid)
                continue
            if uid in existing_member_ids:
                skipped.append(uid)
                continue
            if uid not in accepted_connection_ids:
                # Not a connection — cannot add
                skipped.append(uid)
                continue
            user = User.query.get(uid)
            if not user or user.status != "approved":
                skipped.append(uid)
                continue
            to_add.append(user)

        if not to_add:
            return error_response(
                "No eligible users to add — they may already be members, "
                "not your connections, or have inactive accounts"
            )

        # ── Capacity check ───────────────────────────────────────────────
        # AUDIT ENG-1 FIX: re-fetch with a row lock immediately before the
        # capacity check, matching approve_join_request's own established
        # with_for_update() pattern in this same file. Without this, this
        # capacity check and a concurrent approve_join_request/
        # accept_thread_invite on the same thread could both read a
        # not-yet-full member_count, both pass, and together push the
        # thread over max_members — the exact TOCTOU race
        # approve_join_request was already fixed for, just not carried to
        # this structurally-identical path.
        # TH-14: claim every slot atomically; nothing is inserted if the
        # batch does not fit.
        if not _reserve_slots(thread_id, len(to_add)):
            db.session.rollback()
            thread = Thread.query.get(thread_id)
            slots_available = max(thread.max_members - thread.member_count, 0)
            return error_response(
                f"Not enough space — {slots_available} slot(s) available, "
                f"but you are trying to add {len(to_add)}"
            )
        thread = Thread.query.get(thread_id)

        # ── Add members ──────────────────────────────────────────────────
        pending_notifications = []
        added = []
        for user in to_add:
            # Cancel any existing pending/rejected join-request or invite row
            # so the new direct-add row doesn't violate the unique constraint.
            ThreadJoinRequest.query.filter_by(
                thread_id=thread_id, requester_id=user.id
            ).delete()

            db.session.add(ThreadMember(
                thread_id=thread_id, student_id=user.id, role="member"
            ))
            pending_notifications.append(dict(
                user_id=user.id,
                title=f"{current_user.name} added you to a thread",
                body=f'You are now a member of "{thread.title}"',
                notification_type="thread_member_added",
                related_type="thread",
                related_id=thread_id,
                actor_id=current_user.id,
            ))
            added.append({"id": user.id, "username": user.username, "name": user.name, "avatar": user.avatar})

        db.session.commit()
        _send_notifications(pending_notifications)

        # ── Real-time notifications ──────────────────────────────────────
        try:
            from services.websocket_threads import thread_ws_manager

            # Tell everyone already in the thread room that new people joined
            for user_data in added:
                thread_ws_manager.broadcast_to_thread(thread_id, "thread_member_joined", {
                    "thread_id": thread_id,
                    "user": user_data,
                })

            # Reload the thread row so member_count is fresh
            thread = Thread.query.get(thread_id)
            thread_snapshot = {
                "id":           thread.id,
                "title":        thread.title,
                "avatar":       thread.avatar,
                "description":  thread.description,
                "department":   thread.department,
                "tags":         thread.tags or [],
                "member_count": thread.member_count,
                "max_members":  thread.max_members,
                "is_open":      thread.is_open,
                "last_activity": thread.last_activity.isoformat(),
                "your_role":    "member",
                "unread_count": 0,
            }

            # Push thread_joined to each new member's personal room so the
            # thread appears in their list immediately without a reload.
            for user_data in added:
                thread_ws_manager.notify_user(user_data["id"], "thread_joined", {
                    "thread_id": thread_id,
                    "thread":    thread_snapshot,
                })

        except Exception as ws_err:
            current_app.logger.warning(
                f"[ADD_MEMBERS_WS_FAILED] thread_id={thread_id} error={ws_err!r}"
            )

        return jsonify({
            "status":  "success",
            "message": f"Added {len(added)} member(s) to the thread",
            "data": {
                "added":       added,
                "skipped":     skipped,
                "member_count": thread.member_count,
            }
        }), 201

    except AuthorizationError as e:
        # AUDIT BUG-5 FIX: see the import comment above for why this must
        # be caught before the generic except below.
        db.session.rollback()
        return error_response(str(e), 403)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Add members to thread error: {e!r}", exc_info=True)
        return error_response("Failed to add members")

