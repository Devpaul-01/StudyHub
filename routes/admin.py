"""
routes/admin.py

Operational/admin endpoints. Four routes: health, scheduler status,
AI provider status, and a manual reconciliation trigger. Each is a thin
wrapper over an already-built subsystem — see
ADMIN_ENDPOINTS_IMPLEMENTATION_PLAN.md for why these four and not more.

Registered as a sibling top-level blueprint (same pattern as
routes/student/auth.py's google_bp in app.py), not nested inside
student_bp — see the implementation plan's "Blueprint placement and
CSRF" section for why: student_bp's CSRF double-submit enforcement is
scoped to that blueprint and is designed around browser-session,
cookie-based end-user flows, which isn't the right model for
operator-driven admin/ops endpoints.

Auth (routes/student/helpers.py):
  - ops routes (health, scheduler, ai-providers, reconciliation)  -> admin_required     (admin, system)
  - moderation routes                                             -> moderator_required (admin, moderator)
  - the /admin page itself                                        -> staff_required     (admin, system, moderator)
The page only renders the cards a role can actually use.
"""

from flask import Blueprint, jsonify, current_app, render_template, request
from routes.student.helpers import (
    admin_required, moderator_required, staff_required, success_response, error_response,
    verify_double_submit_csrf,
)
from services.rate_limit_service import limiter, RateLimitTier, user_or_ip_key

admin_bp = Blueprint("admin", __name__, url_prefix="/admin")


@admin_bp.before_request
def enforce_admin_csrf():
    """Same double-submit check student_bp applies to every mutating route.

    These endpoints are authenticated by the access_token cookie, so the
    browser attaches it on any same-site request; SameSite=Lax alone does
    not stop a sibling subdomain. The admin page's client already sends
    X-CSRF-Token on every POST. Nothing here is exempt.
    """
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    verify_double_submit_csrf()


# Batch 5: admin panel UI. The four routes below (health, scheduler,
# ai-providers, reconciliation) already existed as a working JSON API
# with no UI anywhere calling any of them — this page is the first
# frontend for them. Same admin_required gate as the API routes, so
# non-admin/system accounts get the same 403 hitting this page that they
# already get hitting the API directly.
@admin_bp.route("", methods=["GET"])
@staff_required
def admin_panel(current_user):
    # Same role sets as the endpoint gates, so a card is only rendered for
    # a role whose requests to it would succeed.
    return render_template(
        "admin.html",
        can_ops=current_user.role in ("admin", "system"),
        can_moderate=current_user.role in ("admin", "moderator"),
    )


@admin_bp.route("/health", methods=["GET"])
@admin_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def admin_health(current_user):
    from extensions import db, redis_client
    from sqlalchemy import text
    import time

    data = {}

    try:
        db.session.execute(text("SELECT 1"))
        data["database"] = {"connected": True}
    except Exception as e:
        data["database"] = {"connected": False, "error": str(e)}

    try:
        start = time.monotonic()
        redis_client.ping()
        latency_ms = round((time.monotonic() - start) * 1000, 2)
        data["redis"] = {"connected": True, "latency_ms": latency_ms}
    except Exception as e:
        data["redis"] = {"connected": False, "error": str(e)}

    data["email_configured"] = bool(
        current_app.config.get("MAIL_USERNAME") and current_app.config.get("MAIL_PASSWORD")
    )
    data["rate_limiter_storage"] = (
        "redis" if str(current_app.config.get("RATE_LIMIT_STORAGE_URI", "")).startswith("redis")
        else "memory"
    )
    data["environment"] = current_app.config.get("FLASK_ENV", "unknown")

    return jsonify({"status": "success", "data": data})


@admin_bp.route("/scheduler", methods=["GET"])
@admin_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def admin_scheduler_status(current_user):
    from scheduler import scheduler

    jobs = []
    if scheduler.running:
        for job in scheduler.get_jobs():
            jobs.append({
                "id": job.id,
                "name": job.name,
                "next_run_time": job.next_run_time.isoformat() if job.next_run_time else None,
                "trigger": str(job.trigger),
            })

    return jsonify({
        "status": "success",
        "data": {
            "running": scheduler.running,
            "jobs": jobs,
        }
    })


@admin_bp.route("/ai-providers", methods=["GET"])
@admin_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def admin_ai_provider_status(current_user):
    from services.ai_provider_service import provider_manager

    return jsonify({
        "status": "success",
        "data": provider_manager.get_stats(),
    })


@admin_bp.route("/reconciliation/run", methods=["POST"])
@admin_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def admin_trigger_reconciliation(current_user):
    from services.reconciliation_service import reconcile_denormalized_counts

    report = reconcile_denormalized_counts()

    return jsonify({
        "status": "success",
        "message": "Reconciliation complete",
        "data": {
            "counters_checked": report.counters_checked,
            "drifts_found": len(report.drifts_found),
            "corrected_count": report.corrected_count,
            "alerted_only_count": report.alerted_only_count,
            "checked_at": _iso_utc(report.checked_at),
        }
    })


# ============================================================================
# MODERATION QUEUE (Batch 5)
# ============================================================================
#
# PostReport rows were being written (routes/student/posts/crud.py's
# report route) ever since that model existed, but nothing anywhere
# ever read them back — no endpoint listed pending reports, resolved
# one, or issued a warning, even though UserWarning (models.py) existed
# for exactly that purpose and was never used by any route either.
# MessageReport is new this batch (see models.py's MessageReport
# docstring for why — message reports were never even persisted before
# this).
#
# Uses moderator_required (routes/student/helpers.py), not
# admin_required — a moderator reviewing reports is this feature's
# primary user, not a secondary admin capability. See the matching note
# on moderator_required's definition for the precedent this follows.

from models import db, PostReport, MessageReport, UserWarning, User, Post, Message
from datetime import datetime


def _iso_utc(value):
    """ISO-8601 with an explicit UTC marker.

    The models store naive UTC datetimes. A string without an offset is
    parsed by browsers as *local* time, which shifted every timestamp in
    the panel by the viewer's UTC offset.
    """
    if value is None:
        return None
    if value.tzinfo is not None:
        return value.isoformat()
    return value.isoformat() + "Z"


def _load_lookups(typed_reports):
    """
    One query each for the users, posts and messages a page of reports
    refers to (typed_reports: [(content_type, report), ...]). The page used
    to cost a User/Post/Message lookup per report.
    """
    user_ids, post_ids, message_ids = set(), set(), set()
    for content_type, report in typed_reports:
        user_ids.update(i for i in (report.reported_by, report.reviewed_by) if i is not None)
        if content_type == "post" and report.post_id is not None:
            post_ids.add(report.post_id)
        elif content_type == "message" and report.message_id is not None:
            message_ids.add(report.message_id)

    def fetch(model, ids):
        if not ids:
            return {}
        return {row.id: row for row in model.query.filter(model.id.in_(ids)).all()}

    return {
        "users": fetch(User, user_ids),
        "posts": fetch(Post, post_ids),
        "messages": fetch(Message, message_ids),
    }


def _report_to_dict(report, content_type, lookups=None):
    if lookups is None:
        lookups = _load_lookups([(content_type, report)])
    users = lookups["users"]
    reporter = users.get(report.reported_by)
    reviewer = users.get(report.reviewed_by)
    data = {
        "id": report.id,
        "type": content_type,
        "reason": report.reason,
        "description": report.description,
        "status": report.status,
        "reported_at": _iso_utc(report.reported_at),
        "reviewed_at": _iso_utc(report.reviewed_at),
        "action_taken": report.action_taken,
        "review_notes": report.review_notes,
        "reporter": {
            "id": reporter.id, "username": reporter.username, "name": reporter.name,
        } if reporter else None,
        "reviewer": {
            "id": reviewer.id, "username": reviewer.username, "name": reviewer.name,
        } if reviewer else None,
    }
    # "removed" content is shown from the snapshot taken when the report was
    # filed, so a report stays reviewable after its content is gone.
    snapshot = report.content_snapshot or {}
    if content_type == "post":
        post = lookups["posts"].get(report.post_id)
        data["content_id"] = report.post_id
        if post:
            data["content_preview"] = {
                "title": post.title,
                "excerpt": (post.text_content or "")[:200],
                "author_id": post.student_id,
                "removed": False,
            }
        elif snapshot:
            data["content_preview"] = {
                "title": snapshot.get("title"),
                "excerpt": (snapshot.get("excerpt") or "")[:200],
                "author_id": snapshot.get("author_id"),
                "removed": True,
            }
        else:
            data["content_preview"] = None
    else:  # "message"
        message = lookups["messages"].get(report.message_id)
        data["content_id"] = report.message_id
        if message:
            data["content_preview"] = {
                "body": (message.body or "")[:200],
                "sender_id": message.sender_id,
                "removed": bool(message.is_deleted),
            }
        elif snapshot:
            data["content_preview"] = {
                "body": (snapshot.get("body") or "")[:200],
                "sender_id": snapshot.get("sender_id"),
                "removed": True,
            }
        else:
            data["content_preview"] = None
    return data


STATUS_FILTERS = ("pending", "reviewed", "all")
TYPE_FILTERS = ("post", "message", "all")
MAX_PER_PAGE = 100


@admin_bp.route("/moderation/reports", methods=["GET"])
@moderator_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def list_moderation_reports(current_user):
    """
    List content reports (posts and messages together) for the moderation
    queue.

    Query params:
      status: "pending" (default) | "reviewed" | "all"
      type:   "post" | "message" | "all" (default)
      page, per_page: pagination (default 1, 20; max per_page 100)

    Order: the pending queue is oldest-first (the report that has waited
    longest comes first); "reviewed" and "all" are newest-first.

    Filtering, ordering and the LIMIT happen in SQL. Each table contributes
    at most page * per_page rows, which are merged and sliced, so the cost
    depends on the page requested rather than on the whole report history.
    """
    status = request.args.get("status", "pending")
    content_type = request.args.get("type", "all")
    if status not in STATUS_FILTERS:
        return error_response(f"status must be one of: {', '.join(STATUS_FILTERS)}", 400)
    if content_type not in TYPE_FILTERS:
        return error_response(f"type must be one of: {', '.join(TYPE_FILTERS)}", 400)

    page = max(1, request.args.get("page", 1, type=int))
    per_page = min(MAX_PER_PAGE, max(1, request.args.get("per_page", 20, type=int)))
    oldest_first = status == "pending"

    sources = []
    if content_type in ("post", "all"):
        sources.append(("post", PostReport))
    if content_type in ("message", "all"):
        sources.append(("message", MessageReport))

    total = 0
    candidates = []  # (content_type, report)
    for kind, model in sources:
        query = model.query
        if status != "all":
            query = query.filter(model.status == status)
        total += query.order_by(None).count()
        order = (model.reported_at.asc(), model.id.asc()) if oldest_first \
            else (model.reported_at.desc(), model.id.desc())
        candidates.extend(
            (kind, row) for row in query.order_by(*order).limit(page * per_page).all()
        )

    candidates.sort(
        key=lambda pair: (pair[1].reported_at or datetime.min, pair[1].id, pair[0]),
        reverse=not oldest_first,
    )
    start = (page - 1) * per_page
    page_rows = candidates[start:start + per_page]

    lookups = _load_lookups(page_rows)
    reports = [_report_to_dict(row, kind, lookups) for kind, row in page_rows]

    return success_response("Reports loaded", data={
        "reports": reports,
        "pagination": {
            "page": page, "per_page": per_page, "total": total,
            "pages": (total + per_page - 1) // per_page,
        },
    })


@admin_bp.route("/moderation/reports/<report_type>/<int:report_id>/resolve", methods=["POST"])
@moderator_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def resolve_moderation_report(current_user, report_type, report_id):
    """
    Mark a report reviewed.

    report_type: "post" | "message" (matches the "type" field each
    report in GET .../reports already carries, so the frontend never
    has to guess which table a given report id belongs to).

    Body: { "action_taken": "content_removed" | "warning_issued" |
            "no_action" | "...", "review_notes": "optional free text" }
    """
    if report_type not in ("post", "message"):
        return error_response("report_type must be 'post' or 'message'", 400)

    model = PostReport if report_type == "post" else MessageReport
    report = model.query.get(report_id)
    if not report:
        return error_response("Report not found", 404)

    try:
        data = request.get_json(silent=True) or {}
        action_taken = (data.get("action_taken") or "").strip()
        if not action_taken:
            return error_response("action_taken is required")

        report.status = "reviewed"
        report.reviewed_by = current_user.id
        report.review_notes = (data.get("review_notes") or "").strip() or None
        report.action_taken = action_taken
        report.reviewed_at = datetime.utcnow()
        db.session.commit()

        return success_response("Report resolved", data=_report_to_dict(report, report_type))
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Resolve moderation report error: {str(e)}")
        return error_response("Failed to resolve report")


@admin_bp.route("/moderation/warnings", methods=["POST"])
@moderator_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def issue_warning(current_user):
    """
    Issue a warning to a user. UserWarning (models.py) existed with no
    route anywhere ever writing to it.

    Body: { "user_id": int, "reason": "...", "severity": "low" | "medium" | "high",
            "description": "optional longer explanation",
            "related_type": "post" | "message" (optional),
            "related_id": int (optional) }

    related_type/related_id let a warning point back at the specific
    report, post, or message that prompted it — both columns already
    existed on UserWarning with nothing populating them.
    """
    try:
        data = request.get_json(silent=True) or {}
        user_id = data.get("user_id")
        reason = (data.get("reason") or "").strip()
        severity = (data.get("severity") or "low").strip()
        description = (data.get("description") or "").strip() or None
        related_type = (data.get("related_type") or "").strip() or None
        related_id = data.get("related_id")

        if not user_id or not reason:
            return error_response("user_id and reason are required")
        if len(reason) > 200:  # matches UserWarning.reason's db.String(200)
            return error_response("reason is too long (200 characters max)")
        if severity not in ("low", "medium", "high"):
            return error_response("severity must be low, medium, or high")

        user = User.query.get(user_id)
        if not user:
            return error_response("User not found", 404)

        warning = UserWarning(
            user_id=user_id,
            issued_by=current_user.id,
            reason=reason,
            severity=severity,
            description=description,
            related_type=related_type,
            related_id=related_id,
        )
        db.session.add(warning)
        db.session.commit()

        return success_response("Warning issued", data={
            "id": warning.id, "user_id": user_id, "severity": severity,
            "issued_at": _iso_utc(warning.issued_at),
        }), 201
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Issue warning error: {str(e)}")
        return error_response("Failed to issue warning")


@admin_bp.route("/moderation/warnings/<int:user_id>", methods=["GET"])
@moderator_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def get_user_warnings(current_user, user_id):
    """A user's warning history — useful context before issuing a new one."""
    user = User.query.get(user_id)
    if not user:
        return error_response("User not found", 404)

    warnings = UserWarning.query.filter_by(user_id=user_id).order_by(
        UserWarning.issued_at.desc()
    ).all()

    return success_response("Warnings loaded", data={
        "user": {"id": user.id, "username": user.username, "name": user.name},
        "warnings": [{
            "id": w.id, "reason": w.reason, "description": w.description,
            "severity": w.severity, "issued_by": w.issued_by,
            "related_type": w.related_type, "related_id": w.related_id,
            "is_active": w.is_active, "issued_at": _iso_utc(w.issued_at),
        } for w in warnings],
        "total": len(warnings),
    })
