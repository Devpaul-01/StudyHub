"""
StudyHub - Posts: Comments and replies

Split from posts.py per Document 1 (Architecture Refactor) §2.3 as part of
Phase 2 (God-file splitting). This is a pure move — function bodies,
decorators, routes, and logic are unchanged from the original posts.py.
See routes/student/posts/__init__.py for the sub-blueprint aggregation
that re-exposes all routes under the same paths as before.
"""

from flask import Blueprint, request, jsonify, current_app, Response, stream_with_context
import json
from werkzeug.utils import secure_filename
from sqlalchemy import or_, and_, func, desc, exists
from sqlalchemy.orm import aliased
import datetime
import re
import os
import time
import traceback

import mimetypes
from datetime import date, timedelta
from collections import defaultdict
import logging

import random
logger = logging.getLogger(__name__)

from models import (
    User, StudentProfile, Post, Comment, Connection, PostReaction, PostReport,
    Bookmark, PostFollow, Mention, ReputationHistory, BookmarkFolder,
    ThreadMember, UserActivity, PostView, CommentHelpfulMark, CommentLike,
    ThreadJoinRequest, Thread
)
from extensions import db
from routes.student.helpers import (
    token_required, success_response, error_response,
    save_file, ALLOWED_IMAGE_EXT, ALLOWED_DOCUMENT_EXT
)

from routes.student.idempotency import idempotent
from services.post_validation import clean_text, clean_resources, COMMENT_TEXT_MAX
from services.post_service import (
    extract_public_id,
    detect_and_create_mentions,
    check_spam,
    update_user_activity,
)
from services import notification_service
from services.reputation_service import award_reputation, reverse_reputation, action_points
from services.atomic_counters import adjust_counter
from services.badge_triggers import schedule_badge_check
from sqlalchemy.exc import IntegrityError
from services.activity_service import record_live_activity
# Phase 5b (Document 4 §1): like_comment/mark_comment_helpful -> BURST_OK
# (low-risk, high-frequency); create/edit/delete comment, mark/unmark
# solution -> WRITE_HEAVY; comment list/replies GETs -> BURST_OK.
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key

import cloudinary

try:
    from services.storage import cloudinary_storage, filename_service
    STORAGE_AVAILABLE = True
    logger.info("Storage module available")
except ImportError as e:
    STORAGE_AVAILABLE = False
    logger.warning(f"Storage module not available: {str(e)}")
except Exception as e:
    STORAGE_AVAILABLE = False
    logger.warning(f"Storage initialization failed: {str(e)}")

import base64

posts_comments_bp = Blueprint("posts_comments", __name__)
@posts_comments_bp.route("/posts/<int:post_id>/unmark-solution", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def unmark_solution(current_user, post_id):  # Changed from mark_solution
    """
    Unmark a specific comment as the solution
    """
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        if post.student_id != current_user.id:
            return error_response("Only post author can unmark solution", 403)  # Fixed message
        
        if post.post_type not in ["question","problem"]:
            return error_response("Only questions and problems can be unmarked")
        
        data = request.get_json(silent=True) or {}
        comment_id = data.get("comment_id")
        
        if not comment_id:
            return error_response("comment_id is required")
        
        comment = Comment.query.get(comment_id)
        if not comment or comment.post_id != post_id:
            return error_response("Comment not found or doesn't belong to this post", 404)
        
        # Serialize concurrent mark/unmark calls on the same post.
        post = Post.query.filter_by(id=post_id).with_for_update().populate_existing().first()

        if not comment.is_solution:
            # Idempotent: already unmarked (double-click / retry).
            return success_response("Comment unmarked as solution successfully")

        comment.is_solution = False
        post.is_solved = False
        post.solved_at = None

        # Take back the reward paid when this comment was marked (appends a
        # compensating ledger row; a no-op if there is nothing to reverse).
        if comment.student_id != current_user.id:
            reverse_reputation(comment.student_id, "comment_marked_solution", "comment", comment.id)

        db.session.commit()
        return success_response("Comment unmarked as solution successfully")
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Unmark solution error: ", exc_info=True)
        return error_response("Failed to unmark comment as solution", 500)
   

@posts_comments_bp.route("/posts/<int:post_id>/mark-solution", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def mark_solution(current_user, post_id):
    """
    Mark question/problem as solved
    Only ONE comment can be solution - auto-unmarks old one
    """
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        if post.student_id != current_user.id:
            return error_response("Only post author can mark as solved", 403)
        
        if post.post_type not in ["question","problem"]:
            return error_response("Only questions and problems can be marked as solved")
        
        data = request.get_json(silent=True) or {}
        comment_id = data.get("comment_id")
        
        if not comment_id:
            return error_response("comment_id is required")
        
        comment = Comment.query.get(comment_id)
        if not comment or comment.post_id != post_id:
            return error_response("Comment not found or doesn't belong to this post", 404)
        
        # Serialize concurrent mark-solution calls on the same post so two
        # requests cannot both observe "no solution yet" and both pay out.
        post = Post.query.filter_by(id=post_id).with_for_update().populate_existing().first()

        # Idempotent: this comment is already the accepted solution. A
        # repeated call (double-click, retry, replay) changes and pays
        # nothing.
        if comment.is_solution and post.is_solved:
            return success_response(
                "Post marked as solved",
                data={
                    "solved_at": post.solved_at.isoformat() if post.solved_at else None,
                    "solution_comment_id": comment_id,
                },
            )

        # UNMARK the previous solution (if any) and take back its reward.
        for old_solution in Comment.query.filter(
            Comment.post_id == post_id,
            Comment.is_solution.is_(True),
            Comment.id != comment_id,
        ).all():
            old_solution.is_solution = False
            if old_solution.student_id != current_user.id:
                reverse_reputation(
                    old_solution.student_id, "comment_marked_solution",
                    "comment", old_solution.id,
                )
            logger.info(f"Unmarked old solution: Comment {old_solution.id}")

        # Mark new solution
        comment.is_solution = True
        post.is_solved = True
        post.solved_at = datetime.datetime.utcnow()

        commenter = User.query.get(comment.student_id)
        reputation_result = None
        earned_badges = []
        if commenter and commenter.id != current_user.id:
            # One reward per marking event: the key carries solved_at, so a
            # genuine re-mark after an unmark pays again (the unmark
            # reversed the first payment) but a replay of the same request
            # cannot. Reputation, badge awards and the notifications all
            # share THIS route's single commit.
            reputation_result = award_reputation(
                commenter.id, "comment_marked_solution", "comment", comment_id,
                idempotency_key=(
                    f"comment_marked_solution:comment:{comment_id}:"
                    f"{post.solved_at.isoformat()}"
                ),
            )

            from services import badge_service
            for badge_name in ("Problem Solver", "Genius"):
                awarded_badge = badge_service.check_and_award_badge(commenter.id, badge_name)
                if awarded_badge is not None:
                    earned_badges.append((awarded_badge.badge_id, badge_name))

            # Only notify when a reward was actually paid (None == duplicate).
            if reputation_result is not None:
                notification_service.notify(
                    user_id=commenter.id,
                    title="Your answer was marked as the solution!",
                    body=(
                        f'"{post.title}" '
                        f'(+{action_points("comment_marked_solution")} reputation)'
                    ),
                    notification_type="solution_accepted",
                    related_type="post",
                    related_id=post_id,
                    actor_id=current_user.id,
                )

            # Followers of the post (the solver was notified above, so is skipped)
            notification_service.notify_post_followers(
                post_id, post.title, current_user.id, current_user.name,
                kind="solution", exclude_user_ids={commenter.id},
            )
        
        db.session.commit()

        if commenter and commenter.id != current_user.id:
            for badge_id, badge_name in earned_badges:
                record_live_activity(
                    commenter.id,
                    'badge_earned',
                    {'badge_id': badge_id, 'badge_name': badge_name},
                    scope='global',
                )

            record_live_activity(
                commenter.id,
                'answer_marked_solution',
                {
                    'post_id': post_id,
                    'post_title': post.title,
                    'comment_id': comment_id,
                },
                scope='global',
            )

            if reputation_result is not None and getattr(reputation_result, 'leveled_up', False):
                record_live_activity(
                    commenter.id,
                    'reputation_level_up',
                    {'new_level_name': reputation_result.new_level_name},
                    scope='global',
                )

        return success_response(
            "Post marked as solved",
            data={
                "solved_at": post.solved_at.isoformat(),
                "solution_comment_id": comment_id
            }
        )
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Mark solved error: ", exc_info=True)
        return error_response("Failed to mark as solved", 500)

@posts_comments_bp.route("/comments/<int:comment_id>/like", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def like_comment(current_user, comment_id):
    try:
        user = User.query.get(current_user.id)
        if not user:
            return error_response("User not found")
        comment = Comment.query.get(comment_id)
        if not comment:
            return error_response("Comment not found")
        if comment.is_deleted:
            return error_response("Comment has been deleted")
        post = Post.query.get(comment.post_id)
        if post and post.is_locked:
            return error_response("Post is locked")

        existing = CommentLike.query.filter_by(student_id=current_user.id, comment_id=comment_id).first()
        if existing:
            # Unlike. Only the request that actually removed the row moves the counter.
            removed = CommentLike.query.filter_by(id=existing.id).delete(synchronize_session=False)
            if removed:
                adjust_counter(Comment, comment_id, "likes_count", -1)
            db.session.commit()
            return success_response("Comment unliked", data={"liked": False, "count": comment.likes_count})

        # Like. The unique constraint decides the winner of concurrent requests.
        try:
            with db.session.begin_nested():
                db.session.add(CommentLike(comment_id=comment_id, student_id=current_user.id))
        except IntegrityError:
            db.session.rollback()
            comment = Comment.query.get(comment_id)
            return success_response("Comment liked", data={"liked": True, "count": comment.likes_count})

        adjust_counter(Comment, comment_id, "likes_count", 1)

        # Notify the comment author once per liker (dedupe=True: like -> unlike
        # -> like must not notify again).
        if comment.student_id != current_user.id:
            notification_service.notify(
                user_id=comment.student_id,
                title=f"{current_user.name} liked your comment",
                body="",
                notification_type="like",
                related_type="comment",
                related_id=comment_id,
                actor_id=current_user.id,
                dedupe=True,
            )
        db.session.commit()
        return success_response("Comment liked", data={"liked": True, "count": comment.likes_count})
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Comment like error: ", exc_info=True)
        return error_response("Failed to like comment", 500)


@posts_comments_bp.route("/comments/<int:comment_id>/mark-helpful", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def mark_comment_helpful(current_user, comment_id):
    """
    Mark a comment as helpful
    - User can mark multiple comments as helpful
    - Cannot mark own comment as helpful
    """
    try:
        comment = Comment.query.get(comment_id)
        if not comment:
            return error_response("Comment not found", 404)
        
        if comment.is_deleted:
            return error_response("Comment has been deleted", 400)
        
        # ✅ Cannot mark own comment
        if comment.student_id == current_user.id:
            return error_response("Cannot mark your own comment as helpful", 403)
        
        # Lock this marker's row for the comment (if any) so a double-click
        # cannot run two toggles interleaved.
        existing = (
            CommentHelpfulMark.query
            .filter_by(comment_id=comment_id, user_id=current_user.id)
            .with_for_update()
            .first()
        )

        # ── UNMARK: soft-delete. The row is PERMANENTLY RETAINED as the
        # record that this (comment, marker) pair was already counted, so a
        # later re-mark can never be paid a second time (see
        # CommentHelpfulMark).
        if existing is not None and existing.is_active:
            existing.is_active = False
            adjust_counter(Comment, comment.id, "helpful_count", -1)
            adjust_counter(User, comment.student_id, "total_helpful", -1)
            adjust_counter(User, comment.student_id, "total_helps_received", -1)
            db.session.commit()
            return success_response(
                "Comment unmarked helpful",
                data={"is_helpful": False, "count": comment.helpful_count},
            )

        # ── RE-MARK after an unmark: reactivate. Counters are restored but
        # NO reputation is awarded -- it was paid when the row was created.
        if existing is not None:
            existing.is_active = True
            existing.marked_at = datetime.datetime.utcnow()
            adjust_counter(Comment, comment.id, "helpful_count", 1)
            adjust_counter(User, comment.student_id, "total_helpful", 1)
            adjust_counter(User, comment.student_id, "total_helps_received", 1)
            db.session.commit()
            return success_response(
                "Comment marked as helpful",
                data={"is_helpful": True, "count": comment.helpful_count},
            ), 201

        # ── FIRST MARK: create the row, bump counters and pay the author
        # in ONE transaction (the old commit-then-award pair could lose or
        # double a reward). The row is created inside a savepoint: if a
        # concurrent request from the same user won the race, the UNIQUE
        # constraint rejects this insert and the request resolves to the
        # (already marked) state instead of a 500.
        try:
            with db.session.begin_nested():
                db.session.add(CommentHelpfulMark(
                    comment_id=comment_id,
                    user_id=current_user.id,
                    marked_at=datetime.datetime.utcnow(),
                    is_active=True,
                ))
        except IntegrityError:
            db.session.rollback()
            comment = Comment.query.get(comment_id)
            return success_response(
                "Comment marked as helpful",
                data={"is_helpful": True, "count": comment.helpful_count},
            )

        adjust_counter(Comment, comment.id, "helpful_count", 1)
        adjust_counter(User, comment.student_id, "total_helpful", 1)
        adjust_counter(User, comment.student_id, "total_helps_received", 1)

        # One payout per (comment, marker): same key main's earlier fix used.
        award_reputation(
            comment.student_id, "comment_marked_helpful", "comment", comment_id,
            idempotency_key=f"helpful:{comment_id}:{current_user.id}",
        )

        # Helpful badges depend on total_helpful; evaluate them off the
        # request path once this transaction commits.
        schedule_badge_check(comment.student_id)

        db.session.commit()

        return success_response(
            "Comment marked as helpful",
            data={"is_helpful": True, "count": comment.helpful_count}
        ), 201
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Mark helpful error: ", exc_info=True)
        return error_response("Failed to mark as helpful", 500)

    

@posts_comments_bp.route("/comments/<int:comment_id>", methods=["PATCH"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def edit_comment(current_user, comment_id):
    """
    Edit your own comment

    Body: {"text_content": "Updated text", "resources": [...]}
    `resources` is optional; when present it replaces the attachments.
    """
    try:
        comment = Comment.query.get(comment_id)
        
        if not comment:
            return error_response("Comment not found", 404)
        post = Post.query.get(comment.post_id)
        if not post:
            return error_response("Post not found or has been deleted")
        
        if comment.student_id != current_user.id:
            return error_response("You can only edit your own comments", 403)
        
        if comment.is_deleted:
            return error_response("Cannot edit a deleted comment", 400)
        if post.is_locked:
            return error_response("This post is locked", 403)

        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error_response("Request body must be a JSON object")
        new_text = clean_text(
            data.get("text_content"), field="Comment", max_len=COMMENT_TEXT_MAX, required=True)
        
        new_resources = clean_resources(data["resources"]) if "resources" in data else None
        text_changed = new_text != comment.text_content
        resources_changed = new_resources is not None and new_resources != (comment.resources or [])
        if not text_changed and not resources_changed:
            return success_response("No changes made")

        comment.text_content = new_text
        if resources_changed:
            comment.resources = new_resources
        comment.edited_at = datetime.datetime.utcnow()
        
        # Re-detect mentions
        # Sync mentions: only newly mentioned users are notified.
        detect_and_create_mentions(
            new_text,
            current_user.id,
            "comment",
            comment_id,
            remove_stale=True
        )
        
        db.session.commit()
        
        return success_response(
            "Comment updated",
            data={"edited_at": comment.edited_at.isoformat(), "resources": comment.resources or []}
        )
        
    except ValueError as e:  # includes ValidationError from the validators
        db.session.rollback()
        return error_response(str(e))
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Edit comment error: ", exc_info=True)
        return error_response("Failed to edit comment", 500)


@posts_comments_bp.route("/comments/<int:comment_id>", methods=["DELETE"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def delete_comment(current_user, comment_id):
    """
    Delete your own comment (soft delete)
    """
    try:
        comment = Comment.query.get(comment_id)
        
        if not comment:
            return error_response("Comment not found", 404)
        
        if comment.student_id != current_user.id:
            return error_response("You can only delete your own comments", 403)
        
        # Idempotent: a repeated delete (double click, retry) must not move the
        # counters a second time.
        if comment.is_deleted:
            return success_response("Comment deleted")

        # Soft delete (keeps the row so replies stay attached). Attachments are
        # dropped so they are no longer retrievable.
        comment.is_deleted = True
        comment.text_content = "[deleted]"
        comment.resources = []

        post = Post.query.get(comment.post_id)
        if post:
            adjust_counter(Post, post.id, "comments_count", -1)
            # Deleting the accepted answer re-opens the question.
            if comment.is_solution:
                comment.is_solution = False
                post.is_solved = False
                post.solved_at = None
        if comment.parent_id:
            parent = Comment.query.get(comment.parent_id)
            if parent:
                adjust_counter(Comment, parent.id, "replies_count", -1)

        db.session.commit()
        
        return success_response("Comment deleted")
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Delete comment error: ", exc_info=True)
        return error_response("Failed to delete comment", 500)


# ============================================================================
# FEED & DISCOVERY
# ===========================================================================
from models import ThreadMember

@posts_comments_bp.route("/comments/create", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
@idempotent("comment-create")
def create_comment(current_user):
    """
    Create comment/reply with file uploads
    
    **IMPORTANT:** Max depth = 1 (only 2 levels total)
    - Level 0: Top-level comments on posts
    - Level 1: Replies to top-level comments
    - Level 2+: NOT ALLOWED
    """
    try:
        is_spam, spam_reason = check_spam(current_user.id, "comment")
        if is_spam:
            return error_response(f"Rate limit exceeded: {spam_reason}", 429)
        
        # Get form data
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error_response("Request body must be a JSON object", 400)

        post_id = data.get("post_id")
        parent_id = data.get("parent_id")
        if isinstance(post_id, bool) or not isinstance(post_id, int):
            return error_response("Post ID is required", 400)
        if parent_id is not None and (isinstance(parent_id, bool) or not isinstance(parent_id, int)):
            return error_response("Invalid parent comment ID", 400)

        text_content = clean_text(
            data.get("text_content"), field="Comment", max_len=COMMENT_TEXT_MAX, required=True)
        validated_resources = clean_resources(data.get("resources", []))

        # Verify post exists
        post = Post.query.get(post_id)
        if not post:
            return error_response("Post not found", 404)
        
        if post.is_locked:
            return error_response("This post is locked", 403)
        
        # ✅ ENFORCE MAX DEPTH = 1 (only 2 levels)
        depth_level = 0
        parent_comment = None
        
        if parent_id:
            parent_comment = Comment.query.get(parent_id)
            if not parent_comment:
                return error_response("Parent comment not found", 404)
            
            # The parent must live on the post being commented on; otherwise a
            # reply could be injected into another post's thread (bypassing
            # that post's lock and corrupting both posts' counters).
            if parent_comment.post_id != post.id:
                return error_response("Parent comment does not belong to this post", 400)

            if parent_comment.is_deleted:
                return error_response("Cannot reply to deleted comment", 400)
            
            # ✅ STRICT DEPTH CHECK - Block if parent is already level 1
            if parent_comment.depth_level >= 1:
                return error_response(
                    "Cannot reply to this comment. Maximum reply depth reached (2 levels only).",
                    400
                )
            
            depth_level = parent_comment.depth_level + 1
        
        # Create comment
        new_comment = Comment(
            post_id=post_id,
            student_id=current_user.id,
            parent_id=parent_id,
            text_content=text_content,
            depth_level=depth_level,
            resources=validated_resources 
        )
        
        db.session.add(new_comment)
        db.session.flush()
        
        # Counters move atomically (see services/atomic_counters.py)
        if parent_comment:
            adjust_counter(Comment, parent_comment.id, "replies_count", 1)
        adjust_counter(Post, post.id, "comments_count", 1)
        
        # ✅ Detect mentions
        detect_and_create_mentions(
            text_content,
            current_user.id,
            "comment",
            new_comment.id
        )
        
        # ✅ Notify post author (if not self-comment)
        if post.student_id != current_user.id:
            # AUDIT ENG-3 FIX: migrated off a direct Notification(...)
            # construction to notification_service.notify() — same
            # fields, same values, unchanged behavior otherwise. (Distinct
            # from detect_and_create_mentions above, which already routes
            # its own @mention notifications through notify() separately —
            # this is create_comment's own "post author was commented on"
            # notification, an independent event.)
            notification_service.notify(
                user_id=post.student_id,
                title=f"{current_user.name} commented on your post",
                body=f'"{post.title}"',
                notification_type="comment",
                related_type="post",
                related_id=post_id,
                actor_id=current_user.id,
            )

        # Followers of the post (the author was notified above, so is skipped)
        notification_service.notify_post_followers(
            post_id, post.title, current_user.id, current_user.name,
            kind="comment", exclude_user_ids={post.student_id},
        )
        
        # Notify the author of the comment being replied to (unless that is
        # the commenter, or the post author who was already notified above)
        if (parent_comment is not None
                and parent_comment.student_id not in (current_user.id, post.student_id)):
            notification_service.notify(
                user_id=parent_comment.student_id,
                title=f"{current_user.name} replied to your comment",
                body=f'"{post.title}"',
                notification_type="comment",
                related_type="post",
                related_id=post_id,
                actor_id=current_user.id,
            )

        # Update activity
        update_user_activity(current_user.id, "comment")
        
        db.session.commit()
        
        # Fetch author data for response
        author = User.query.get(current_user.id)
        
        return jsonify({
            "status": "success",
            "message": "Comment posted successfully",
            "data": {
                "comment": {
                    "id": new_comment.id,
                    "post_id": new_comment.post_id,
                    "parent_id": new_comment.parent_id,
                    'comments_count': post.comments_count,
                    "text_content": new_comment.text_content,
                    "resources": new_comment.resources,
                    "likes_count": new_comment.likes_count,
                    "replies_count": new_comment.replies_count,
                    "depth_level": new_comment.depth_level, 
                    "helpful_count": new_comment.helpful_count,
                    "is_solution": new_comment.is_solution,
                    "posted_at": new_comment.posted_at.isoformat(),
                    "author": {
                        "id": author.id,
                        "name": author.name,
                        "username": author.username,
                        "avatar": author.avatar
                    },
                    "user_interactions": {
                        "liked": False,
                        "has_marked_helpful": False,
                        "is_author": True
                    },
                    # ✅ NEW: Tell frontend if this comment can receive replies
                    "can_reply": new_comment.depth_level < 1  # Only level 0 can receive replies
                }
            }
        }), 201
    
    except ValueError as e:  # includes ValidationError from the validators
        db.session.rollback()
        return error_response(str(e), 400)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Comment creation error: ", exc_info=True)
        return jsonify({
            "status": "error",
            "message": "Failed to post comment"
        }), 500


@posts_comments_bp.route("/posts/<int:post_id>/comments", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def post_comments(current_user, post_id):
    """
    Comments for a post: top-level comments (depth 0) with their direct
    replies (depth 1).

    Query params: page (default 1), per_page (default 100, max 200) apply to
    the top-level comments. The response includes `pagination`.

    Uses a constant number of queries regardless of thread size. A deleted
    top-level comment that still has live replies is returned as a
    "[deleted]" placeholder so its replies stay visible and attached.
    """
    try:
        post = Post.query.get(post_id)
        if not post:
            return error_response("Post not found", 404)

        post_is_solved = post.is_solved
        page = max(request.args.get("page", 1, type=int) or 1, 1)
        per_page = min(max(request.args.get("per_page", 100, type=int) or 100, 1), 200)

        live_reply = aliased(Comment)
        has_live_reply = exists().where(
            live_reply.parent_id == Comment.id,
            live_reply.is_deleted.is_(False),
        )
        base = Comment.query.filter(
            Comment.post_id == post_id,
            Comment.parent_id.is_(None),
            or_(Comment.is_deleted.is_(False), has_live_reply),
        )
        total = base.count()
        top_comments = base.order_by(
            Comment.is_solution.desc(),
            Comment.likes_count.desc(),
            Comment.posted_at.desc(),
            Comment.id.desc(),
        ).offset((page - 1) * per_page).limit(per_page).all()

        pagination = {
            "page": page, "per_page": per_page, "total": total,
            "has_more": page * per_page < total,
        }
        if not top_comments:
            return success_response("No comments yet for this post", data={
                "comments": [], "pagination": pagination
            })

        comment_ids = [c.id for c in top_comments]
        all_replies = Comment.query.filter(
            Comment.parent_id.in_(comment_ids),
            Comment.is_deleted.is_(False),
            Comment.depth_level == 1,
        ).order_by(Comment.parent_id, Comment.posted_at.asc(), Comment.id.asc()).all()

        reply_map = defaultdict(list)
        for r in all_replies:
            reply_map[r.parent_id].append(r)

        # Batched lookups (authors, my likes, my helpful marks)
        every = top_comments + all_replies
        every_ids = [c.id for c in every]
        authors = {u.id: u for u in User.query.filter(
            User.id.in_({c.student_id for c in every})).all()}
        liked_ids = {row[0] for row in db.session.query(CommentLike.comment_id).filter(
            CommentLike.student_id == current_user.id,
            CommentLike.comment_id.in_(every_ids)).all()}
        helpful_ids = {row[0] for row in db.session.query(CommentHelpfulMark.comment_id).filter(
            CommentHelpfulMark.user_id == current_user.id,
            CommentHelpfulMark.is_active.is_(True),   # soft-deleted marks don't count
            CommentHelpfulMark.comment_id.in_(every_ids)).all()}

        def serialize(c, can_reply):
            deleted = bool(c.is_deleted)
            author = authors.get(c.student_id)
            if deleted or author is None:
                author_data = {"id": None, "name": "[deleted]", "username": None, "avatar": None}
            else:
                author_data = {"id": author.id, "name": author.name,
                               "username": author.username, "avatar": author.avatar}
            return {
                "id": c.id,
                "text_content": "[deleted]" if deleted else c.text_content,
                "post_id": c.post_id,
                "parent_id": c.parent_id,
                "likes_count": c.likes_count,
                "replies_count": c.replies_count,
                "helpful_count": c.helpful_count,
                "resources": [] if deleted else c.resources,
                "is_solution": c.is_solution,
                "is_deleted": deleted,
                "post_is_solved": post_is_solved,
                "is_author": post.student_id == c.student_id,
                "depth_level": c.depth_level,
                "is_you": (not deleted) and c.student_id == current_user.id,
                "posted_at": c.posted_at.isoformat(),
                "can_reply": can_reply and not deleted,
                "author": author_data,
                "user_interactions": {
                    "has_liked": c.id in liked_ids,
                    "has_marked_helpful": c.id in helpful_ids,
                    "is_author": c.student_id == current_user.id,
                },
            }

        comments_data = []
        for c in top_comments:
            item = serialize(c, can_reply=True)
            item["replies"] = [serialize(r, can_reply=False) for r in reply_map.get(c.id, [])]
            comments_data.append(item)

        return jsonify({
            "status": "success",
            "data": {"comments": comments_data, "pagination": pagination},
        })

    except Exception as e:
        current_app.logger.error(f"Comments load error: ", exc_info=True)
        return jsonify({
            "status": "error",
            "message": "Failed to load comments"
        }), 500


@posts_comments_bp.route("/comments/<int:comment_id>/replies", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def comment_replies(current_user, comment_id):
    """
    Get replies for a specific comment
    ✅ ONLY WORKS FOR LEVEL 0 COMMENTS (top-level)
    ✅ RETURNS LEVEL 1 REPLIES ONLY (no nested replies)
    """
    try:
        parent_comment = Comment.query.get(comment_id)
        if not parent_comment:
            return error_response("Comment not found", 404)

        # ✅ BLOCK: If this is already a level 1 comment, it has no replies
        if parent_comment.depth_level >= 1:
            return error_response(
                "This comment cannot have replies (maximum depth reached)",
                400
            )

        # Fetch only direct replies (depth_level = 1)
        replies = Comment.query.filter_by(
            parent_id=comment_id,
            is_deleted=False,
            depth_level=1  # ✅ ENFORCE: Only level 1 replies
        ).order_by(
            Comment.is_solution.desc(),
            Comment.likes_count.desc(),
            Comment.posted_at.desc()
        ).all()

        if not replies:
            return success_response("No replies found", data={
                "replies": [],
                "parent_comment": {
                    "id": parent_comment.id,
                    "depth_level": parent_comment.depth_level
                }
            })

        replies_data = []
        for reply in replies:
            reply_author = User.query.get(reply.student_id)

            reply_liked = CommentLike.query.filter_by(
                student_id=current_user.id,
                comment_id=reply.id
            ).first() is not None

            replies_data.append({
                "id": reply.id,
                "text_content": reply.text_content,
                "likes_count": reply.likes_count,
                "replies_count": 0,  # ✅ Always 0 (level 1 comments cannot have replies)
                "is_you": reply.student_id == current_user.id,
                "post_id": reply.post_id,
                "helpful_count": reply.helpful_count,
                "resources": reply.resources,
                "is_solution": reply.is_solution,
                "depth_level": reply.depth_level,
                "parent_id": reply.parent_id,
                "posted_at": reply.posted_at.isoformat(),
                "can_reply": False,  # ✅ Level 1 comments CANNOT receive replies
                "author": {
                    "id": reply_author.id,
                    "name": reply_author.name,
                    "username": reply_author.username,
                    "avatar": reply_author.avatar
                },
                "user_interactions": {
                    "liked": reply_liked,
                    "is_author": reply.student_id == current_user.id
                }
            })

        return jsonify({
            "status": "success",
            "data": {
                "replies": replies_data,
                "parent_comment": {
                    "id": parent_comment.id,
                    "depth_level": parent_comment.depth_level,
                    "can_receive_replies": True  # ✅ Only level 0 can receive replies
                }
            }
        })

    except Exception as e:
        current_app.logger.error(f"Replies load error: ", exc_info=True)
        return jsonify({"status": "error", "message": "Failed to load replies"}), 500
