"""
StudyHub - Posts: Post CRUD, feed, reactions, and single-post detail endpoints

Split from posts.py per Document 1 (Architecture Refactor) §2.3 as part of
Phase 2 (God-file splitting). This is a pure move — function bodies,
decorators, routes, and logic are unchanged from the original posts.py.
See routes/student/posts/__init__.py for the sub-blueprint aggregation
that re-exposes all routes under the same paths as before.
"""

from flask import Blueprint, request, jsonify, current_app, Response, stream_with_context, render_template
import json
from werkzeug.utils import secure_filename
from sqlalchemy import or_, and_, func, desc, case
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased
import datetime
import re
import os
import time
import traceback
from services.reputation_service import check_and_award_milestone
from services.atomic_counters import adjust_counter
from services.badge_triggers import schedule_badge_check
from sqlalchemy.exc import IntegrityError

import mimetypes
from datetime import date, timedelta
from collections import defaultdict
import logging

import random
logger = logging.getLogger(__name__)

from models import (
    User, StudentProfile, Post, Comment, Connection, PostReaction, PostReport,
    Bookmark, PostFollow, Mention, Notification, ReputationHistory, BookmarkFolder,
    ThreadMember, UserActivity, PostView, CommentHelpfulMark, CommentLike,
    ThreadJoinRequest, Thread
)
from extensions import db
from errors import ValidationError
from routes.student.helpers import (
    token_required, success_response, error_response, parse_pagination,
    save_file, ALLOWED_IMAGE_EXT, ALLOWED_DOCUMENT_EXT
)

from services import feed_cursor
from routes.student.idempotency import idempotent
from services.post_validation import (
    clean_title, clean_text, clean_post_type, clean_department,
    clean_tags, clean_resources, clean_bool,
)
from services.post_service import (
    enqueue_asset_cleanup,
    extract_public_id,
    detect_and_create_mentions,
    check_spam,
    update_user_activity,
)
# Phase 5b (Document 4 §1): react_to_post -> BURST_OK; create/edit/delete/
# report/upload -> WRITE_HEAVY; feed/by-type/by-status/my-posts (read-heavy,
# cache-worthy per Document 4 §2.2) -> PUBLIC_READ; view/quick-view/options-
# menu/metrics -> BURST_OK (cheap, high-frequency reads).
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key, ip_key
from services.moderation_service import delete_post_with_dependents, post_snapshot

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

from services.post_hydration_service import hydrate_post_cards
posts_crud_bp = Blueprint("posts_crud", __name__)

# Trending score, as an integer so keyset comparisons are exact on every
# database: 20*reactions + 15*comments + views  (== 10 x the old
# 2*reactions + 1.5*comments + views/10, i.e. the same ranking).
# Post types that can be marked solved. mark-solved/unmark-solved, the post
# page permissions and the options menu all use this one definition (the menu
# used to offer "solve" for discussion posts that the API then rejected).
SOLVABLE_POST_TYPES = ("question", "problem")

TRENDING_SCORE_SQL = (
    func.coalesce(Post.positive_reactions_count, 0) * 20
    + func.coalesce(Post.comments_count, 0) * 15
    + func.coalesce(Post.views_count, 0)
)
import logging
import json



# ════════════════════════════════════════════════════════════════════
# ENDPOINT
# ═════════════════════════════yj═══════════════════════════════════════
@posts_crud_bp.route("/posts/feed", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_feed(current_user):
    import time
    start_time = time.time()
    request_id = request.headers.get("X-Request-Id") or f"feed_{datetime.datetime.now().strftime('%Y%m%d%H%M%S')}_{random.randint(1000, 9999)}"
    
    try:
        # ── Step 1: Parse request parameters ──────────────────────────────────
        filter_type = request.args.get("filter", "all")
        cursor_str  = request.args.get("cursor")
        limit       = min(request.args.get("limit", 10, type=int), 20)
        post_type   = request.args.get("post_type", "").strip()

        # ── Step 2: Decode cursor ──────────────────────────────────────────────
        try:
            cursor = feed_cursor.decode(cursor_str) if cursor_str else None
        except feed_cursor.InvalidCursor:
            return error_response("Invalid cursor", 400)
        limit = max(limit, 1)

        # ── Step 3: Get user's department ──────────────────────────────────────
        profile = StudentProfile.query.filter_by(user_id=current_user.id).first()
        user_dept = profile.department if profile else None

        # ── Step 4: Build base query ───────────────────────────────────────────
        query = None
        
        if filter_type == "connections":
            conns = Connection.query.filter(
                or_(
                    Connection.requester_id == current_user.id,
                    Connection.receiver_id == current_user.id
                ),
                Connection.status == "accepted"
            ).all()

            conn_ids = [
                c.receiver_id if c.requester_id == current_user.id else c.requester_id
                for c in conns
            ]

            if not conn_ids:
                return jsonify({
                    "status": "success",
                    "data": {
                        "posts": [],
                        "filter": filter_type,
                        "next_cursor": None,
                        "has_more": False,
                        "debug": {"request_id": request_id}
                    }
                })
            query = Post.query.filter(Post.student_id.in_(conn_ids))

        elif filter_type == "department":
            if not user_dept:
                # No department on the profile: there is nothing to match
                # (previously this returned every post with a NULL department).
                return jsonify({
                    "status": "success",
                    "data": {"posts": [], "filter": filter_type, "next_cursor": None,
                             "has_more": False, "debug": {"request_id": request_id}}
                })
            query = Post.query.filter(Post.department == user_dept)

        elif filter_type == "trending":
            week_ago = datetime.datetime.utcnow() - datetime.timedelta(days=7)
            query = Post.query.filter(Post.posted_at >= week_ago)

        elif filter_type == "unsolved":
            query = Post.query.filter(
                Post.post_type.in_(["question", "problem"]),
                Post.is_solved == False
            )
        else:
            query = Post.query

        # ── Step 5: Apply post_type filter ─────────────────────────────────────
        valid_types = ["question", "discussion", "announcement", "resource", "problem"]
        if post_type and post_type in valid_types:
            query = query.filter(Post.post_type == post_type)

        # ── Step 6: Ordering + keyset pagination ──────────────────────────────
        # The cursor stores the sort key of the last returned row, so it must
        # mirror the ORDER BY exactly (see services/feed_cursor.py).
        if filter_type == "trending":
            score = TRENDING_SCORE_SQL
            query = query.order_by(score.desc(), Post.posted_at.desc(), Post.id.desc())
            if cursor and cursor["s"] is not None and cursor["i"] is not None:
                query = query.filter(or_(
                    score < cursor["s"],
                    and_(score == cursor["s"], Post.posted_at < cursor["t"]),
                    and_(score == cursor["s"], Post.posted_at == cursor["t"], Post.id < cursor["i"]),
                ))
            elif cursor:
                return error_response("Invalid cursor", 400)  # legacy cursors can't resume a score ordering
        else:
            score = None
            query = query.order_by(Post.posted_at.desc(), Post.id.desc())
            if cursor:
                if cursor["i"] is None:  # legacy cursor: timestamp only
                    query = query.filter(Post.posted_at < cursor["t"])
                else:
                    query = query.filter(or_(
                        Post.posted_at < cursor["t"],
                        and_(Post.posted_at == cursor["t"], Post.id < cursor["i"]),
                    ))

        # ── Step 7: Execute query ──────────────────────────────────────────────
        posts_raw = query.limit(limit + 1).all()

        has_more = len(posts_raw) > limit
        posts_page = posts_raw[:limit]

        next_cursor = None
        if has_more and posts_page:
            last = posts_page[-1]
            last_score = None
            if score is not None:
                last_score = (last.positive_reactions_count or 0) * 20 \
                    + (last.comments_count or 0) * 15 + (last.views_count or 0)
            next_cursor = feed_cursor.encode(last, last_score)

        if not posts_page:
            return jsonify({
                "status": "success",
                "data": {
                    "posts": [],
                    "filter": filter_type,
                    "next_cursor": None,
                    "has_more": False,
                    "debug": {"request_id": request_id}
                }
            })

        # Batched hydration (authors, reactions, follows, bookmarks, connections,
        # threads, top comments) lives in services/post_hydration_service.py.
        posts_data = hydrate_post_cards(posts_page, current_user.id)

        response_time = round((time.time() - start_time) * 1000, 2)
        
        return jsonify({
            "status": "success",
            "data": {
                "posts": posts_data,
                "filter": filter_type,
                "next_cursor": next_cursor,
                "has_more": has_more,
                "debug": {
                    "request_id": request_id,
                    "response_time_ms": response_time
                }
            }
        })

    except Exception as e:
        db.session.rollback()
        current_app.logger.error("Get feed error: ", exc_info=True)
        return error_response("Failed to load feed", 500)
# ─────────────────────────────────────────────────────────────────────────────
# ENDPOINT 2: Like-only toggle  (replaces the multi-reaction endpoint)
# ─────────────────────────────────────────────────────────────────────────────

def _toggle_like(current_user, post_id):
    """
    Flip the current user's like on a post. Returns (payload, http_status), or
    (None, 404) when the post does not exist.

    Atomic and race-safe: the reaction row and the counter change in one
    transaction, the counter moves with a relative UPDATE (adjust_counter), a
    concurrent duplicate is rejected by the UNIQUE constraint inside a
    savepoint and resolves to "already liked", and the milestone award is
    ledger-based (self-healing) so a failure there cannot discard the like.
    """
    post = Post.query.get(post_id)
    if not post:
        return None, 404

    existing = (
        PostReaction.query
        .filter_by(post_id=post_id, student_id=current_user.id)
        .with_for_update()
        .first()
    )

    if existing:
        # ── UNLIKE ────────────────────────────────────────────────────
        db.session.delete(existing)
        adjust_counter(Post, post_id, "positive_reactions_count", -1)
        db.session.commit()
        return {"liked": False, "count": post.positive_reactions_count}, 200

    # ── LIKE ──────────────────────────────────────────────────────────
    try:
        with db.session.begin_nested():
            db.session.add(PostReaction(
                post_id=post_id,
                student_id=current_user.id,
                reaction_type="like"
            ))
    except IntegrityError:
        db.session.rollback()
        post = Post.query.get(post_id)
        return {"liked": True, "count": post.positive_reactions_count}, 201

    adjust_counter(Post, post_id, "positive_reactions_count", 1)

    # Milestone reputation (never for a self-like), in the SAME transaction,
    # wrapped in a savepoint so a failure cannot discard the like itself.
    if post.student_id != current_user.id:
        try:
            with db.session.begin_nested():
                check_and_award_milestone(post.student_id, post_id=post_id)
        except Exception:
            current_app.logger.error(
                "Like milestone award failed (post_id=%s author_id=%s)",
                post_id, post.student_id, exc_info=True,
            )

    db.session.commit()
    return {"liked": True, "count": post.positive_reactions_count}, 201


@posts_crud_bp.route("/posts/<int:post_id>/react", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def react_to_post(current_user, post_id):
    """
    Toggle a like (kept for backwards compatibility; prefer the idempotent
    PUT/DELETE /posts/<id>/like). Returns { status, data: { liked, count } }.
    """
    try:
        payload, status = _toggle_like(current_user, post_id)
        if payload is None:
            return error_response("Post not found", 404)
        return jsonify({
            "status": "success",
            "message": "Post liked" if payload["liked"] else "Post unliked",
            "data": payload,
        }), status
    except Exception as e:
        db.session.rollback()
        current_app.logger.error("Like toggle error: ", exc_info=True)
        return error_response("Failed to toggle like", 500)


@posts_crud_bp.route("/posts/<int:post_id>/like", methods=["PUT", "DELETE"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def set_post_like(current_user, post_id):
    """
    Idempotent like state: PUT => liked, DELETE => not liked. Repeating a
    request (double click, retry, two tabs) is a no-op and the response always
    carries the authoritative state: { liked, count, changed }.
    """
    try:
        post = Post.query.get(post_id)
        if not post:
            return error_response("Post not found", 404)

        want_liked = request.method == "PUT"
        is_liked = PostReaction.query.filter_by(
            post_id=post_id, student_id=current_user.id).first() is not None

        if is_liked == want_liked:
            payload, changed = {"liked": is_liked, "count": post.positive_reactions_count}, False
        else:
            payload, _ = _toggle_like(current_user, post_id)
            changed = True
        payload["changed"] = changed
        return jsonify({
            "status": "success",
            "message": "Post liked" if payload["liked"] else "Post unliked",
            "data": payload,
        })
    except Exception:
        db.session.rollback()
        current_app.logger.error("Set like error: ", exc_info=True)
        return error_response("Failed to update like", 500)


@posts_crud_bp.route("/posts/resource/upload", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def upload_post_resource(current_user):
    request_id = f"upload_{current_user.id}_{int(time.time())}"
    current_app.logger.info(f"[{request_id}] Upload request initiated | user_id={current_user.id}")

    try:
        # ── User validation ──────────────────────────────────────────────
        user = User.query.get(current_user.id)
        if not user:
            current_app.logger.warning(f"[{request_id}] User not found in DB | user_id={current_user.id}")
            return error_response("User not found")

        current_app.logger.debug(f"[{request_id}] User validated | username={user.username}")

        # ── Storage availability check ───────────────────────────────────
        if not STORAGE_AVAILABLE:
            current_app.logger.error(f"[{request_id}] Storage unavailable | STORAGE_AVAILABLE=False")
            return error_response("File uploads are temporarily unavailable")

        # ── File presence check ──────────────────────────────────────────
        if 'file' not in request.files:
            current_app.logger.warning(f"[{request_id}] No file key in request | form_keys={list(request.files.keys())}")
            return error_response("No file provided")

        file = request.files['file']

        if not file or not file.filename:
            current_app.logger.warning(f"[{request_id}] File object invalid or missing filename | file={file}")
            return error_response("Invalid file")

        raw_filename = file.filename
        filename = secure_filename(raw_filename)
        current_app.logger.info(f"[{request_id}] File received | raw_filename={raw_filename!r} | secured_filename={filename!r}")

        # ── File categorisation ──────────────────────────────────────────
        file_type = filename_service.get_file_category(filename)
        current_app.logger.debug(f"[{request_id}] File categorised | file_type={file_type}")

        # ── Path generation ──────────────────────────────────────────────
        folder, generated_filename = filename_service.get_post_file_path(
            current_user.id,
            filename,
            file_type
        )
        current_app.logger.debug(
            f"[{request_id}] Storage path resolved | folder={folder!r} | generated_filename={generated_filename!r}"
        )

        # ── Resource type mapping ────────────────────────────────────────
        resource_type_map = {"image": "image", "video": "video", "document": "raw"}
        resource_type = resource_type_map.get(file_type, "auto")
        current_app.logger.debug(
            f"[{request_id}] Cloudinary resource type mapped | file_type={file_type} → resource_type={resource_type}"
        )

        # ── Image validation (Document 3 §3) ──────────────────────────────
        # Re-encodes from decoded pixel data, structurally ruling out an
        # SVG/polyglot payload mislabeled with an image extension — the
        # file_type categorisation above is extension-based and can't
        # catch that on its own.
        #
        # AUDIT ENG-6 fix: this endpoint previously validated images but
        # NOT documents — the document branch went straight from
        # secure_filename() (extension-based, spoofable) to Cloudinary
        # upload with no magic-number check, unlike its five sibling
        # upload endpoints (messages.py::upload_message_resource,
        # threads/messaging.py::upload_thread_attachment, etc.), all of
        # which already call validate_document_mime. Added the matching
        # elif branch below, same call shape as the working sibling in
        # threads/messaging.py::upload_thread_attachment: derive the
        # expected MIME via mimetypes.guess_type() (same technique that
        # sibling uses) and check it against the file's real magic-number
        # signature.
        upload_target = file
        if file_type == "image":
            from services.upload_validation_service import validate_and_normalize_image
            try:
                upload_target = validate_and_normalize_image(file)
            except ValidationError as e:
                current_app.logger.warning(f"[{request_id}] Image validation failed | error={e}")
                return error_response(str(e))
        elif file_type == "document":
            from services.upload_validation_service import validate_document_mime
            expected_mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
            try:
                validate_document_mime(file, {expected_mime})
            except ValidationError as e:
                current_app.logger.warning(f"[{request_id}] Document validation failed | error={e}")
                return error_response(str(e))

        # ── Cloudinary upload ────────────────────────────────────────────
        current_app.logger.info(
            f"[{request_id}] Starting Cloudinary upload | folder={folder!r} | resource_type={resource_type}"
        )
        result = cloudinary_storage.upload_file(
            upload_target,
            folder,
            generated_filename,
            resource_type=resource_type
        )

        if not result["success"]:
            current_app.logger.error(
                f"[{request_id}] Cloudinary upload failed | error={result['error']!r} | "
                f"folder={folder!r} | resource_type={resource_type}"
            )
            return error_response(f"Upload failed: {result['error']}")

        url = result["url"]
        current_app.logger.info(
            f"[{request_id}] Upload successful | url={url!r} | file_type={file_type} | filename={filename!r}"
        )

        # ── Build response ───────────────────────────────────────────────
        resource = {"url": url, "type": file_type, "filename": filename}
        current_app.logger.debug(f"[{request_id}] Response payload built | resource={resource}")

        return jsonify({"status": "success", "data": resource})

    except Exception as e:
        current_app.logger.error(
            f"[{request_id}] Unhandled exception during upload | user_id={current_user.id} | error={e}",
            exc_info=True
        )
        return error_response("Failed to upload file", 500)

# ============================================================================
# HELPER FUNCTIONS
#
# Document 1 §2.3 / Document 2 §3.10: extract_public_id,
# update_post_reaction_count, detect_and_create_mentions, check_spam, and
# update_user_activity moved to services/post_service.py (imported at the
# top of this file). check_helpful_milestones has now ALSO moved to
# services/post_service.py, since services/badge_service.py exists now —
# the layering blocker that used to keep it here is resolved. Import it
# from services.post_service at call sites instead.
# ============================================================================


# ============================================================================
# POST CRUD OPERATIONS
# ============================================================================
# Add these endpoints to your posts.py file

@posts_crud_bp.route("/posts/by-type", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_posts_by_type(current_user):
    """
    Get posts filtered by post_type
    
    Query params:
    - post_type: question, discussion, announcement, resource, problem (required)
    - page: Page number (default: 1)
    - per_page: Posts per page (default: 20)
    - department: Optional filter by department
    - tags: Optional comma-separated tags
    """
    try:
        # Get query parameters
        post_type = request.args.get("post_type", "").strip().lower()
        page, per_page = parse_pagination()
        department = request.args.get("department", "").strip()
        tags = request.args.get("tags", "").strip()
        
        # Validate post_type
        valid_types = ["question", "discussion", "announcement", "resource", "problem"]
        if not post_type:
            return error_response("post_type is required", 400)
        
        if post_type not in valid_types:
            return error_response(
                f"Invalid post_type. Must be one of: {', '.join(valid_types)}", 
                400
            )
        
        # Build query
        query = Post.query.filter_by(post_type=post_type)
        
        # Apply optional filters
        if department:
            query = query.filter_by(department=department)
        
        if tags:
            tag_list = [t.strip() for t in tags.split(",")]
            # Filter posts that have ANY of the specified tags.
            # H-7 fix: '&&' is a PostgreSQL-array-only operator that doesn't
            # exist for a plain db.JSON column (and would raise on SQLite).
            # .contains() on each tag — ORed together — is dialect-portable
            # and matches the pattern already used by get_posts_by_tag()
            # elsewhere in this file.
            query = query.filter(
                or_(*[Post.tags.contains([t]) for t in tag_list])
            )
        
        # Order by most recent
        query = query.order_by(Post.posted_at.desc())
        
        # Paginate
        paginated = query.paginate(page=page, per_page=per_page, error_out=False)

        # ── Batch load everything for this page instead of per-post queries
        # (Document 4 §4: same author/reaction/bookmark batching pattern
        # get_feed() already uses) ──────────────────────────────────────────
        page_posts = paginated.items
        page_post_ids = [p.id for p in page_posts]
        page_author_ids = list({p.student_id for p in page_posts})

        authors_map = {u.id: u for u in User.query.filter(User.id.in_(page_author_ids)).all()} if page_author_ids else {}

        reactions_map = {
            r.post_id: r
            for r in PostReaction.query.filter(
                PostReaction.post_id.in_(page_post_ids),
                PostReaction.student_id == current_user.id
            ).all()
        } if page_post_ids else {}

        bookmarks_map = {
            b.post_id: b
            for b in Bookmark.query.filter(
                Bookmark.post_id.in_(page_post_ids),
                Bookmark.student_id == current_user.id
            ).all()
        } if page_post_ids else {}

        other_author_ids = [aid for aid in page_author_ids if aid != current_user.id]
        connections_map = {}
        if other_author_ids:
            conns = Connection.query.filter(
                or_(
                    and_(Connection.requester_id == current_user.id, Connection.receiver_id.in_(other_author_ids)),
                    and_(Connection.receiver_id == current_user.id, Connection.requester_id.in_(other_author_ids))
                )
            ).all()
            for c in conns:
                other = c.receiver_id if c.requester_id == current_user.id else c.requester_id
                connections_map[other] = c.status

        # Build response
        posts_data = []
        for post in page_posts:
            author = authors_map.get(post.student_id)

            # Check user interactions
            user_reacted = reactions_map.get(post.id)
            user_bookmarked = bookmarks_map.get(post.id)

            # Check connection status
            connection_status = connections_map.get(author.id) if author and author.id != current_user.id else None

            posts_data.append({
                "id": post.id,
                "title": post.title,
                "excerpt": post.text_content[:200] if post.text_content else None,
                "post_type": post.post_type,
                "department": post.department,
                "tags": post.tags,
                "resources": post.resources,
                "thread_enabled": post.thread_enabled,
                "is_solved": post.is_solved if post.post_type in ["question", "problem"] else None,
                "is_pinned": post.is_pinned,
                "reactions_count": post.positive_reactions_count or 0,
                "comments_count": post.comments_count,
                "views_count": post.views_count,
                "bookmarks_count": post.bookmark_count,
                "bookmark_count": post.bookmark_count or 0,
                "posted_at": post.posted_at.isoformat(),
                "is_author": post.student_id == current_user.id,
                "connection_status": connection_status,
                "author": {
                    "id": author.id,
                    "username": author.username,
                    "name": author.name,
                    "avatar": author.avatar,
                    "reputation_level": author.reputation_level
                } if author else None,
                "user_interactions": {
                    "user_reacted": bool(user_reacted),
                    "reaction_type": user_reacted.reaction_type if user_reacted else None,
                    "bookmarked": bool(user_bookmarked)
                }
            })
        
        return jsonify({
            "status": "success",
            "data": {
                "posts": posts_data,
                "post_type": post_type,
                "filters": {
                    "department": department or None,
                    "tags": tag_list if tags else None
                },
                "pagination": {
                    "page": page,
                    "per_page": per_page,
                    "total": paginated.total,
                    "pages": paginated.pages,
                    "has_next": paginated.has_next,
                    "has_prev": paginated.has_prev
                }
            }
        })
        
    except Exception as e:
        current_app.logger.error(f"Get posts by type error: ", exc_info=True)
        return error_response("Failed to load posts", 500)

@posts_crud_bp.route("/posts/<int:post_id>/options-menu", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_post_options_menu(current_user, post_id):
    """
    Get fresh data for post options menu
    Returns current state of all interactions for accurate UI rendering
    """
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        author = User.query.get(post.student_id)
        
        # Check user's current interactions
        user_followed = PostFollow.query.filter_by(
            post_id=post_id,
            student_id=current_user.id
        ).first() is not None
        
       
        # Check connection status with author
        connection_status = None
        has_connection  = False
        
        if author and author.id != current_user.id:
            connection = Connection.query.filter(
                or_(
                    and_(Connection.requester_id == current_user.id, Connection.receiver_id == author.id),
                    and_(Connection.requester_id == author.id, Connection.receiver_id == current_user.id)
                )
            ).first()
            
            if connection:
                connection_status = connection.status
                # Only an accepted connection counts as connected (get_post
                # already did this; a pending/rejected request used to count).
                has_connection = connection.status == "accepted"
                
        
        # Check thread status
        thread_data = None
        if post.thread_enabled:
            thread = Thread.query.filter_by(post_id=post_id).first()
            if thread:
                is_member = ThreadMember.query.filter_by(
                    thread_id=thread.id,
                    student_id=current_user.id
                ).first() is not None
                
                join_request = ThreadJoinRequest.query.filter_by(
                    thread_id=thread.id,
                    requester_id=current_user.id
                ).first()
                
                thread_data = {
                    "thread_id": thread.id,
                    "is_member": is_member,
                    "request_status": join_request.status if join_request else None,
                    "requires_approval": thread.requires_approval
                }
        
        # Determine if post can be marked solved
        can_solve = post.post_type in SOLVABLE_POST_TYPES and post.student_id == current_user.id
        
        return jsonify({
            "status": "success",
            "data": {
                "post_id": post_id,
                "is_author": post.student_id == current_user.id,
                "post_type": post.post_type,
                "is_solved": post.is_solved,
                "is_locked": post.is_locked,
                "interactions": {
                    "followed": user_followed,
                    "bookmarked": Bookmark.query.filter_by(
                        post_id=post_id, student_id=current_user.id
                    ).first() is not None
                },
                "author": {
                    "id": author.id,
                    "name": author.name,
                    'connection': has_connection,
                    "username": author.username,
                    "connection_status": connection_status
                } if author else None,
                "thread": thread_data,
                "permissions": {
                    "can_edit": post.student_id == current_user.id,
                    "can_delete": post.student_id == current_user.id,
                    "can_solve": can_solve,
                    "can_mark_solution": can_solve
                }
            }
        })
        
    except Exception as e:
        current_app.logger.error(f"Get post options menu error: ", exc_info=True)
        return error_response("Failed to load post options", 500)


@posts_crud_bp.route("/posts/by-status", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_posts_by_status(current_user):
    """
    Get posts grouped by solved/unsolved status
    Only applicable to 'question' and 'problem' post types
    
    Query params:
    - status: solved, unsolved, all (default: all)
    - post_type: Optional filter (question, problem, or both)
    - page: Page number (default: 1)
    - per_page: Posts per page (default: 20)
    - department: Optional filter by department
    """
    try:
        # Get query parameters
        status = request.args.get("status", "all").strip().lower()
        post_type = request.args.get("post_type", "").strip().lower()
        page, per_page = parse_pagination()
        department = request.args.get("department", "").strip()
        
        # Validate status
        valid_statuses = ["solved", "unsolved", "all"]
        if status not in valid_statuses:
            return error_response(
                f"Invalid status. Must be one of: {', '.join(valid_statuses)}", 
                400
            )
        
        # Build base query for solvable post types
        if post_type and post_type in ["question", "problem"]:
            query = Post.query.filter_by(post_type=post_type)
        else:
            # Both question and problem types
            query = Post.query.filter(
                Post.post_type.in_(["question", "problem"])
            )
        
        # Apply status filter
        if status == "solved":
            query = query.filter_by(is_solved=True)
        elif status == "unsolved":
            query = query.filter_by(is_solved=False)
        # if status == "all", don't filter by is_solved
        
        # Apply optional department filter
        if department:
            query = query.filter_by(department=department)
        
        # Order: unsolved first (if status=all), then by most recent
        if status == "all":
            query = query.order_by(
                Post.is_solved.asc(),  # False (unsolved) comes before True (solved)
                Post.posted_at.desc()
            )
        else:
            query = query.order_by(Post.posted_at.desc())
        
        # Paginate
        paginated = query.paginate(page=page, per_page=per_page, error_out=False)
        
        # Get counts for summary
        total_query = Post.query.filter(
            Post.post_type.in_(["question", "problem"])
        )
        if department:
            total_query = total_query.filter_by(department=department)
        if post_type and post_type in ["question", "problem"]:
            total_query = total_query.filter_by(post_type=post_type)
        
        solved_count = total_query.filter_by(is_solved=True).count()
        unsolved_count = total_query.filter_by(is_solved=False).count()

        # ── Batch load everything for this page instead of per-post queries
        # (Document 4 §4: same author/reaction/bookmark batching pattern
        # get_feed() already uses) ──────────────────────────────────────────
        page_posts = paginated.items
        page_post_ids = [p.id for p in page_posts]
        page_author_ids = list({p.student_id for p in page_posts})
        solved_post_ids = [p.id for p in page_posts if p.is_solved]

        authors_map = {u.id: u for u in User.query.filter(User.id.in_(page_author_ids)).all()} if page_author_ids else {}

        reactions_map = {
            r.post_id: r
            for r in PostReaction.query.filter(
                PostReaction.post_id.in_(page_post_ids),
                PostReaction.student_id == current_user.id
            ).all()
        } if page_post_ids else {}

        bookmarks_map = {
            b.post_id: b
            for b in Bookmark.query.filter(
                Bookmark.post_id.in_(page_post_ids),
                Bookmark.student_id == current_user.id
            ).all()
        } if page_post_ids else {}

        # Solution comments (one per solved post) + their authors, batched
        solutions_map = {}
        solution_authors_map = {}
        if solved_post_ids:
            solutions = Comment.query.filter(
                Comment.post_id.in_(solved_post_ids),
                Comment.is_solution == True
            ).all()
            solutions_map = {s.post_id: s for s in solutions}
            solution_author_ids = list({s.student_id for s in solutions})
            if solution_author_ids:
                solution_authors_map = {
                    u.id: u for u in User.query.filter(User.id.in_(solution_author_ids)).all()
                }

        # Build response
        posts_data = []
        for post in page_posts:
            author = authors_map.get(post.student_id)

            # Check user interactions
            user_reacted = reactions_map.get(post.id)
            user_bookmarked = bookmarks_map.get(post.id)

            # Get solution comment if solved
            solution_comment = None
            if post.is_solved:
                solution = solutions_map.get(post.id)
                if solution:
                    solution_author = solution_authors_map.get(solution.student_id)
                    solution_comment = {
                        "id": solution.id,
                        "text_preview": solution.text_content[:100] + "..." if len(solution.text_content) > 100 else solution.text_content,
                        "author": {
                            "id": solution_author.id,
                            "username": solution_author.username,
                            "name": solution_author.name,
                            "avatar": solution_author.avatar
                        } if solution_author else None
                    }
            
            posts_data.append({
                "id": post.id,
                "title": post.title,
                "excerpt": post.text_content[:200] if post.text_content else None,
                "post_type": post.post_type,
                "department": post.department,
                "tags": post.tags,
                "is_solved": post.is_solved,
                "solved_at": post.solved_at.isoformat() if post.solved_at else None,
                "solution_comment": solution_comment,
                "reactions_count": post.positive_reactions_count or 0,
                "comments_count": post.comments_count,
                "views_count": post.views_count,
                "bookmark_count": post.bookmark_count or 0,
                "posted_at": post.posted_at.isoformat(),
                "is_author": post.student_id == current_user.id,
                "author": {
                    "id": author.id,
                    "username": author.username,
                    "name": author.name,
                    "avatar": author.avatar,
                    "reputation_level": author.reputation_level
                } if author else None,
                "user_interactions": {
                    "user_reacted": bool(user_reacted),
                    "reaction_type": user_reacted.reaction_type if user_reacted else None,
                    "bookmarked": bool(user_bookmarked)
                }
            })
        
        return jsonify({
            "status": "success",
            "data": {
                "posts": posts_data,
                "summary": {
                    "total": solved_count + unsolved_count,
                    "solved": solved_count,
                    "unsolved": unsolved_count,
                    "solved_percentage": round((solved_count / (solved_count + unsolved_count) * 100), 1) if (solved_count + unsolved_count) > 0 else 0
                },
                "filters": {
                    "status": status,
                    "post_type": post_type or "all",
                    "department": department or None
                },
                "pagination": {
                    "page": page,
                    "per_page": per_page,
                    "total": paginated.total,
                    "pages": paginated.pages,
                    "has_next": paginated.has_next,
                    "has_prev": paginated.has_prev
                }
            }
        })
        
    except Exception as e:
        current_app.logger.error(f"Get posts by status error: ", exc_info=True)
        return error_response("Failed to load posts", 500)
        
        

@posts_crud_bp.route("/posts/<int:post_id>/view", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def view_post(current_user, post_id):
    """
    Record that the current user viewed a post. views_count = number of
    *unique* viewers (the author is not counted). Idempotent and safe under
    concurrent duplicate requests: the (user_id, post_id) unique constraint
    decides, and only the request that inserted the row moves the counter.
    """
    try:
        post = Post.query.get(post_id)
        if not post:
            return error_response("Post not found", 404)
        if post.student_id == current_user.id:
            return success_response("Own post")

        try:
            db.session.add(PostView(user_id=current_user.id, post_id=post_id))
            db.session.flush()
        except IntegrityError:
            db.session.rollback()
            return success_response("Already viewed")

        adjust_counter(Post, post.id, "views_count", 1)
        db.session.commit()
        return success_response("Post viewed")
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"View post error: ", exc_info=True)
        return error_response("Failed to view posts", 500)


@posts_crud_bp.route("/posts/<int:post_id>/metrics", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_post_metrics(current_user, post_id):
    """
    Get detailed engagement metrics for a post
    Useful for analytics dashboard
    """
    try:
        post = Post.query.get(post_id)
        if not post:
            return error_response("Post not found", 404)
        
        # Get reaction breakdown
        reactions = db.session.query(
            PostReaction.reaction_type,
            func.count(PostReaction.id).label('count')
        ).filter(
            PostReaction.post_id == post_id
        ).group_by(PostReaction.reaction_type).all()
        
        # Get activity timeline (last 7 days)
        week_ago = datetime.datetime.utcnow() - datetime.timedelta(days=7)
        daily_views = db.session.query(
            func.date(PostView.viewed_at).label('date'),
            func.count(PostView.id).label('views')
        ).filter(
            PostView.post_id == post_id,
            PostView.viewed_at >= week_ago
        ).group_by(func.date(PostView.viewed_at)).all()
        
        # Get comment rate (comments per hour)
        time_since_post = (datetime.datetime.utcnow() - post.posted_at).total_seconds() / 3600
        comment_rate = post.comments_count / max(time_since_post, 1)
        
        return jsonify({
            "status": "success",
            "data": {
                "post_id": post_id,
                "total_views": post.views_count,
                "total_reactions": post.positive_reactions_count,
                "total_comments": post.comments_count,
                "total_bookmarks": post.bookmark_count,
                "reaction_breakdown": {r[0]: r[1] for r in reactions},
                "engagement_rate": (post.positive_reactions_count + post.comments_count) / max(post.views_count, 1),
                "comment_rate_per_hour": round(comment_rate, 2),
                "daily_views": [{"date": str(d[0]), "views": d[1]} for d in daily_views],
                "is_trending": post.views_count > 100 and comment_rate > 5
            }
        })
        
    except Exception as e:
        current_app.logger.error(f"Get metrics error: ", exc_info=True)
        return error_response("Failed to load metrics", 500)
        

@posts_crud_bp.route("/posts/<int:post_id>/report", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def report_post(current_user, post_id):
    """
    Report post for moderation
    Body: {"reason": "spam", "description": "Details..."}
    """
    try:
        post = Post.query.get(post_id)
        if not post:
            return error_response("Post not found", 404)
        
        if post.student_id == current_user.id:
            return error_response("You can't report your own post", 400)

        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return error_response("Request body must be a JSON object")
        reason = data.get("reason") or ""
        description = data.get("description") or ""
        if not isinstance(reason, str) or not isinstance(description, str):
            return error_response("reason and description must be strings")
        reason = reason.strip()
        description = description.strip()
        if len(description) > 2000:
            return error_response("Description too long (maximum 2000 characters)")
        
        valid_reasons = ["spam", "harassment", "inappropriate", "misinformation", "other"]
        if reason not in valid_reasons:
            return error_response(f"Reason must be one of: {', '.join(valid_reasons)}")
        
        # Check if already reported by this user
        existing = PostReport.query.filter_by(
            post_id=post_id,
            reported_by=current_user.id,
            status="pending"
        ).first()
        
        if existing:
            return error_response("You've already reported this post", 409)
        
        report = PostReport(
            post_id=post_id,
            reported_by=current_user.id,
            reason=reason,
            description=description,
            content_snapshot=post_snapshot(post),
        )
        db.session.add(report)
        db.session.commit()
        
        return success_response("Report submitted. Our team will review it.")

    except IntegrityError:
        # Two submits raced past the check above and the partial unique
        # index (uq_post_reports_pending_per_reporter) rejected the second.
        db.session.rollback()
        return error_response("You've already reported this post", 409)

    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Report error: ", exc_info=True)
        return error_response("Failed to submit report", 500)

@posts_crud_bp.route("/posts/create", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
@idempotent("post-create")
def create_post(current_user):
    """
    Create a new post
    
    Supports:
    - Text content
    - File attachments (images, videos, documents)
    - Tags for discovery
    - Thread collaboration toggle
    - @mentions detection
    
    Body (JSON):
    - title: Post title (required)
    - text_content: Post body
    - post_type: question, discussion, announcement, resource, problem
    - department: Department tag
    - tags: Array of tags
    - thread_enabled: Boolean
    - resources: Array of uploaded file URLs
    """
    try:
        # Spam check
        is_spam, spam_reason = check_spam(current_user.id, "post")
        if is_spam:
            return error_response(f"Rate limit exceeded: {spam_reason}", 429)
        
        # Get JSON data
        data = request.get_json(silent=True)

        if not data:
            return error_response("No data provided")
        if not isinstance(data, dict):
            return error_response("Request body must be a JSON object")

        # Validation (shared rules live in services/post_validation.py)
        title = clean_title(data.get("title"))
        text_content = clean_text(data.get("text_content"))
        post_type = clean_post_type(data.get("post_type"))

        # Department defaults to the profile's department
        if "department" in data:
            department = clean_department(data.get("department"))
        else:
            profile = StudentProfile.query.filter_by(user_id=current_user.id).first()
            department = profile.department if profile else None

        tags = clean_tags(data.get("tags", []))
        validated_resources = clean_resources(data.get("resources", []))

        # Thread settings
        thread_enabled = clean_bool(data.get("thread_enabled", False), "thread_enabled")

        # Create post
        new_post = Post(
            student_id=current_user.id,
            title=title,
            text_content=text_content,
            post_type=post_type,
            department=department,
            tags=tags,
            posted_at = datetime.datetime.utcnow(),
            thread_enabled=thread_enabled,
            resources=validated_resources  # Array of resource URLs
        )
        
        db.session.add(new_post)
        db.session.flush()  # Get post ID
        
        # Create thread if enabled (TH-03): the shared service also adds the
        # creator's ThreadMember row, validates the payload and stores
        # department/tags, so a post thread behaves like every other thread.
        created_thread = None
        if thread_enabled:
            from services.thread_service import (
                ThreadValidationError, create_thread_row,
            )
            try:
                created_thread = create_thread_row(
                    current_user,
                    title=data.get("thread_title") or title,
                    description=data.get("thread_description"),
                    tags=tags,
                    max_members=data.get("max_members"),
                    requires_approval=data.get("requires_approval", True),
                    post_id=new_post.id,
                    member_ids=data.get("member_ids"),
                    cap_per_week=False,      # a post is its own rate-limited action
                    default_description="Study Discussion",
                )
            except ThreadValidationError as thread_err:
                db.session.rollback()
                return error_response(str(thread_err), thread_err.status)
        
        # Detect mentions
        mentioned_users = detect_and_create_mentions(
            text_content,
            current_user.id,
            "post",
            new_post.id
        )
        
        # Update user stats
        # Atomic in SQL: a Python-side read-modify-write loses increments when
        # two posts are created at once (two tabs, two app instances).
        User.query.filter_by(id=current_user.id).update(
            {User.total_posts: func.coalesce(User.total_posts, 0) + 1},
            synchronize_session=False,
        )
        db.session.expire(current_user, ["total_posts"])  # reload on next read
        # Evaluate badges (First Post, Prolific Writer...) once this commits.
        schedule_badge_check(current_user.id)
        
        # Update activity
        update_user_activity(current_user.id, "post")
        
        db.session.commit()

        if created_thread is not None:
            from services.thread_service import notify_added_members
            notify_added_members(current_user, created_thread)
        
        return success_response(
            "Post created successfully!",
            data={
                "post": {
                    "id": new_post.id,
                    "title": new_post.title,
                    "post_type": new_post.post_type,
                    "thread_enabled": new_post.thread_enabled,
                    "posted_at": new_post.posted_at.isoformat()
                },
                "mentioned_users": mentioned_users
            }
        ), 201
        
    except ValueError as e:
        db.session.rollback()
        return error_response(str(e))
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Create post error: ", exc_info=True)
        return error_response("Failed to create post", 500)

@posts_crud_bp.route("/posts/<int:post_id>/quick-view", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def quick_view_post(current_user, post_id):
    """Get single post with full details"""
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        # ✅ FIXED: Proper return statement (was missing try/except indent)
        return jsonify({
            "status": "success", 
            "data": {
                "id": post.id, 
                "title": post.title, 
                "content": post.text_content
            }
        })
    
    except Exception as e:  # ✅ FIXED: This was incorrectly indented
        db.session.rollback()
        current_app.logger.error(f"Get post error: ", exc_info=True)
        return error_response("Failed to get post", 500)

@posts_crud_bp.route("/posts/view/<int:post_id>", methods=["GET"])
@token_required
def view_post_page(current_user, post_id):
    """
    Dedicated single-post detail PAGE (not a page before this — see the
    long header comment this project's profile.py already has on
    view_profile_page() for the matching precedent; this route follows
    the same /<resource>/view/<id> convention so it doesn't collide with
    the existing GET /posts/<id> JSON API directly below).

    Before this page existed, a post opened from search.html or
    profile-view.html could only show a lightweight read-only preview
    modal (see the old search.preview.js), and feed2.html's own post
    card UI (reactions, full comment thread, mark-solved, etc.) was never
    reachable outside the main feed itself — not from search results, not
    from another user's profile. This page gives posts one real,
    shareable, fully-functional destination that both of those surfaces
    (and the feed itself) can link to instead of duplicating that UI.

    The page itself fetches GET /posts/<id> and GET /posts/<id>/comments
    via the browser's own request (see static/js/post-view/post-view.js),
    the same pattern profile-view.html and search.html already use.
    """
    return render_template("post-view.html")


@posts_crud_bp.route("/posts/<int:post_id>", methods=["GET"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def get_post(current_user, post_id):
    """Get single post with full details"""
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        # NOTE: reading a post does not change views_count; views are recorded
        # (once per viewer) by POST /posts/<id>/view.

        # Get author info
        author = User.query.get(post.student_id)
        author_profile = StudentProfile.query.filter_by(user_id=author.id).first() if author else None
        
        # Check user's interactions
        user_reaction = PostReaction.query.filter_by(
            post_id=post_id,
            student_id=current_user.id
        ).first()
        
        user_bookmark = Bookmark.query.filter_by(
            post_id=post_id,
            student_id=current_user.id
        ).first()
        
        user_following = PostFollow.query.filter_by(
            post_id=post_id,
            student_id=current_user.id
        ).first()
        
        # Get reaction breakdown
        reactions = db.session.query(
            PostReaction.reaction_type,
            func.count(PostReaction.id).label('count')
        ).filter(
            PostReaction.post_id == post_id
        ).group_by(PostReaction.reaction_type).all()
        
        reaction_counts = {r[0]: r[1] for r in reactions}
        
        # Check if user is author
        is_author = post.student_id == current_user.id
        
        # Check connection with author
        connection_status = "none"
        if author and author.id != current_user.id:
            connection = Connection.query.filter(
                or_(
                    and_(Connection.requester_id == current_user.id, Connection.receiver_id == author.id),
                    and_(Connection.requester_id == author.id, Connection.receiver_id == current_user.id)
                ),
                Connection.status == "accepted"
            ).first()
            if connection:
                connection_status = "connected"
        
        return jsonify({
            "status": "success",
            "data": {
                "post": {
                    "id": post.id,
                    "title": post.title,
                    "text_content": post.text_content,
                    "post_type": post.post_type,
                    "department": post.department,
                    "tags": post.tags,
                    "resources": post.resources,
                    "thread_enabled": post.thread_enabled,
                    "is_solved": post.is_solved,
                    "is_pinned": post.is_pinned,
                    "is_locked": post.is_locked,
                    "posted_at": post.posted_at.isoformat(),
                    "edited_at": post.edited_at.isoformat() if post.edited_at else None,
                    "solved_at": post.solved_at.isoformat() if post.solved_at else None
                },
                "stats": {
                    "reactions_count": post.positive_reactions_count,
                    "comments_count": post.comments_count,
                    "views": post.views_count,
                    "bookmark_count": post.bookmark_count or 0,
                    "reactions": reaction_counts
                },
                "author": {
                    "id": author.id,
                    "username": author.username,
                    "name": author.name,
                    "avatar": author.avatar,
                    "reputation": author.reputation,
                    "reputation_level": author.reputation_level,
                    "department": author_profile.department if author_profile else None
                } if author else None,
                "user_interaction": {
                    "reaction": user_reaction.reaction_type if user_reaction else None,
                    "bookmarked": bool(user_bookmark),
                    "following": bool(user_following),
                    "is_author": is_author
                },
                "permissions": {
                    "can_edit": is_author,
                    "can_delete": is_author,
                    "can_mark_solved": is_author and post.post_type in SOLVABLE_POST_TYPES,
                    "can_comment": not post.is_locked,
                    "connection_with_author": connection_status
                }
            }
        })
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Get post error: ", exc_info=True)
        return error_response("Failed to load post", 500)

@posts_crud_bp.route("/posts/<int:post_id>/edit", methods=["PATCH"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def edit_post(current_user, post_id):
    """
    Edit your own post
    
    Can update: title, text_content, tags, resources, thread_enabled
    Cannot change: post_type, department (for integrity)
    """
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        # Verify ownership
        if post.student_id != current_user.id:
            return error_response("You can only edit your own posts", 403)
        
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error_response("Request body must be a JSON object")
        changes = []
        
        # Update title
        if "title" in data:
            new_title = clean_title(data["title"])
            if new_title != post.title:
                post.title = new_title
                changes.append("title")
        
        # Update content
        if "text_content" in data:
            new_content = clean_text(data["text_content"])
            if new_content != post.text_content:
                post.text_content = new_content
                changes.append("content")
                
                # Sync mentions: only newly mentioned users are notified,
                # users no longer mentioned are dropped.
                detect_and_create_mentions(
                    new_content,
                    current_user.id,
                    "post",
                    post_id,
                    remove_stale=True
                )
        
        # Update tags
        if "tags" in data:
            post.tags = clean_tags(data["tags"])
            changes.append("tags")

        if "resources" in data:
            new_resources = clean_resources(data["resources"])
            if new_resources != (post.resources or []):
                post.resources = new_resources
                changes.append("resources")
        
        # Update thread enabled (only if no threads exist yet)
        if "thread_enabled" in data:
            enable = clean_bool(data["thread_enabled"], "thread_enabled")
            if post.threads.count() == 0:  # No thread exists yet
                post.thread_enabled = enable  # the service requires the post to allow threads
                db.session.flush()
                if enable:
                    # Enabling creates the thread through the same shared
                    # service (and rules) as create_post.
                    from services.thread_service import (
                        ThreadValidationError, create_thread_row,
                    )
                    try:
                        create_thread_row(
                            current_user,
                            title=data.get("thread_title") or post.title,
                            description=data.get("thread_description"),
                            tags=post.tags,
                            max_members=data.get("max_members"),
                            requires_approval=data.get("requires_approval", True),
                            post_id=post.id,
                            member_ids=data.get("member_ids"),
                            cap_per_week=False,
                            default_description="Study Discussion",
                        )
                    except ThreadValidationError as thread_err:
                        db.session.rollback()
                        return error_response(str(thread_err), thread_err.status)
                changes.append("thread_enabled")
        
        if changes:
            post.edited_at = datetime.datetime.utcnow()
            db.session.commit()
            
            return success_response(
                "Post updated successfully",
                data={
                    "changes": changes,
                    "edited_at": post.edited_at.isoformat()
                }
            )
        else:
            return success_response("No changes made")
        
    except ValueError as e:  # includes ValidationError from the validators
        db.session.rollback()
        return error_response(str(e))
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Edit post error: ", exc_info=True)
        return error_response("Failed to update post", 500)


@posts_crud_bp.route("/posts/<int:post_id>", methods=["DELETE"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def delete_post(current_user, post_id):
    """
    Delete your own post

    The cascade and cleanup rules live in
    services.moderation_service.delete_post_with_dependents.
    """
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        # Verify ownership
        if post.student_id != current_user.id:
            return error_response("You can only delete your own posts", 403)

        # Shared with moderator removal (services/moderation_service.py): cleans
        # up rows the ORM cascades miss (H-3) and detaches any reports so a
        # report can no longer block the author from deleting their post.
        assets = delete_post_with_dependents(post)

        db.session.commit()

        # Files are removed only once the delete has committed (retryable job).
        enqueue_asset_cleanup(assets)
        
        return success_response("Post deleted successfully")
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Delete post error: ", exc_info=True)
        return error_response("Failed to delete post", 500)


# ============================================================================
# POST INTERACTIONS - Likes, Reactions, Bookmarks
# ============================================================================


@posts_crud_bp.route("/posts/<int:post_id>/mark-solved", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def mark_solved(current_user, post_id):
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        if post.student_id != current_user.id:
            return error_response("Only post author can mark as solved", 403)
        
        if post.post_type not in ["question","problem"]:
            return error_response("Only questions and problems can be marked as solved")
        
        post.is_solved = True
        post.solved_at = datetime.datetime.utcnow()  # Add this
        
        db.session.commit()  # ADD THIS LINE
        
        return success_response("Post marked as solved successfully")
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Mark solved error: ", exc_info=True)
        return error_response("Failed to mark post as solved", 500)
        

@posts_crud_bp.route("/posts/<int:post_id>/unmark-solved", methods=["POST"])
@limiter.limit(RateLimitTier.WRITE_HEAVY, key_func=user_or_ip_key)
@token_required
def unmark_solved(current_user, post_id):
    try:
        post = Post.query.get(post_id)
        
        if not post:
            return error_response("Post not found", 404)
        
        if post.student_id != current_user.id:
            return error_response("Only post author can unmark as solved", 403)
        
        if post.post_type not in SOLVABLE_POST_TYPES:
            return error_response("Only questions and problems can be unmarked as solved")
        post.is_solved = False
        post.solved_at = None
        # One UPDATE instead of loading every comment of the post.
        Comment.query.filter(
            Comment.post_id == post.id, Comment.is_solution.is_(True)
        ).update({"is_solution": False}, synchronize_session=False)
        db.session.commit()
        return success_response("Post unmarked as solved successfully")
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"UnMark solved error: ", exc_info=True)
        return error_response("Failed to unmark post as solved", 500)

@posts_crud_bp.route("/posts/<int:post_id>/follow", methods=["POST"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def follow_post(current_user, post_id):
    """
    Follow post to get notifications of new activity
    """
    try:
        post = Post.query.get(post_id)
        if not post:
            return error_response("Post not found", 404)
        
        existing = PostFollow.query.filter_by(
            post_id=post_id,
            student_id=current_user.id
        ).first()
        
        if existing:
            return error_response("Already following this post", 409)
        
        follow = PostFollow(
            post_id=post_id,
            student_id=current_user.id
        )
        db.session.add(follow)
        try:
            db.session.commit()
        except IntegrityError:
            # A concurrent request (double click / second tab) followed first.
            db.session.rollback()
            return error_response("Already following this post", 409)
        
        return success_response("Now following post"), 201
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Follow post error: ", exc_info=True)
        return error_response("Failed to follow post", 500)

@posts_crud_bp.route("/posts/<int:post_id>/unfollow", methods=["DELETE"])
@limiter.limit(RateLimitTier.BURST_OK, key_func=user_or_ip_key)
@token_required
def unfollow_post(current_user, post_id):
    """
    Unfollow post (stop notifications)
    """
    try:
        follow = PostFollow.query.filter_by(
            post_id=post_id,
            student_id=current_user.id
        ).first()
        
        if not follow:
            return error_response("Not following this post", 404)
        
        db.session.delete(follow)
        db.session.commit()
        
        return success_response("Unfollowed post")
        
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Unfollow post error: ", exc_info=True)
        return error_response("Failed to unfollow post", 500)


# ============================================================================
# COMMENTS & REPLIES
# ============================================================================

@posts_crud_bp.route("/posts/my-posts", methods=["GET"])
@limiter.limit(RateLimitTier.PUBLIC_READ, key_func=user_or_ip_key)
@token_required
def get_my_posts(current_user):
    """
    Get all posts created by current user
    """
    try:
        page = request.args.get("page", 1, type=int)
        per_page = 20
        
        paginated = Post.query.filter_by(
            student_id=current_user.id
        ).order_by(Post.posted_at.desc()).paginate(
            page=page, per_page=per_page, error_out=False
        )
        
        posts_data = []
        for post in paginated.items:
            posts_data.append({
                "id": post.id,
                "title": post.title,
                "post_type": post.post_type,
                "is_solved": post.is_solved,
                "reactions_count": post.positive_reactions_count,
                "comments_count": post.comments_count,
                "is_pinned": post.is_pinned,
                "views_count": post.views_count,
                "posted_at": post.posted_at.isoformat()
            })
        
        return jsonify({
            "status": "success",
            "data": {
                "posts": posts_data,
                "pagination": {
                    "page": page,
                    "total": paginated.total,
                    "pages": paginated.pages
                }
            }
        })
        
    except Exception as e:
        current_app.logger.error(f"Get my posts error: ", exc_info=True)
        return error_response("Failed to load your posts", 500)


