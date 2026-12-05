"""
routes/admin.py

Operational/admin endpoints and the moderation queue.

  ops (thin wrappers over already-built subsystems):
    GET  /admin/health               database / Redis / config summary
    GET  /admin/scheduler            scheduled jobs and their last runs
    GET  /admin/ai-providers         AI gateway status
    POST /admin/reconciliation/run   manual counter reconciliation (takes the scheduler's lock)
  moderation:
    GET  /admin/moderation/reports                              the queue
    POST /admin/moderation/reports/<type>/<id>/resolve          resolve + carry out the action
    POST /admin/moderation/warnings                             issue a warning
    GET  /admin/moderation/warnings/<user_id>                   a user's warning history
  page:
    GET  /admin                      the panel (static/js/admin/admin.init.js)

Registered as a sibling top-level blueprint (same pattern as
routes/student/auth.py's google_bp in app.py), not nested inside student_bp.
It therefore has its own CSRF before_request (enforce_admin_csrf) applying
the same double-submit check student_bp uses; every POST needs it.

Full request/response documentation: API_REFERENCE.md (Admin) and openapi.yml.

Auth (routes/student/helpers.py):
  - ops routes (health, scheduler, ai-providers, reconciliation)  -> admin_required     (admin, system)
  - moderation routes                                             -> moderator_required (admin, moderator)
  - the /admin page itself                                        -> staff_required     (admin, system, moderator)
The page only renders the cards a role can actually use.
"""

from functools import wraps

from flask import Blueprint, jsonify, current_app, redirect, render_template, request, url_for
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
def _redirect_browsers_to_login(view):
    """The role gates answer with JSON, which is right for the API but not
    for a person who opened /admin in a browser without being signed in.
    Turn a 401 on a browser (HTML) navigation into a redirect to the login
    page; API-style requests still get the JSON error."""
    @wraps(view)
    def wrapper(*args, **kwargs):
        response = view(*args, **kwargs)
        status = response[1] if isinstance(response, tuple) else getattr(response, "status_code", 200)
        if status == 401 and request.accept_mimetypes.accept_html and not request.is_json:
            return redirect(url_for("student.student_auth.login"))
        return response
    return wrapper


@admin_bp.route("", methods=["GET"], strict_slashes=False)  # /admin and /admin/
@_redirect_browsers_to_login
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
    """
    Connectivity and configuration summary.

    Failure details go to the server log, not the response: driver errors
    can carry hostnames, ports and usernames, and "'NoneType' object has no
    attribute 'ping'" is a code error, not a status an operator can act on.
    The response distinguishes "not configured" from "configured but
    unreachable".
    """
    import extensions
    from extensions import db
    from sqlalchemy import text
    import time

    data = {}

    try:
        db.session.execute(text("SELECT 1"))
        data["database"] = {"connected": True}
    except Exception:
        # A failed statement leaves the session needing a rollback; without
        # it every later query on this session fails too.
        db.session.rollback()
        current_app.logger.error("Admin health: database check failed", exc_info=True)
        data["database"] = {"connected": False, "error": "unreachable"}

    # Read at call time: extensions.redis_client is bound during app setup.
    redis_client = getattr(extensions, "redis_client", None)
    if redis_client is None:
        data["redis"] = {"connected": False, "configured": False, "error": "not configured"}
    else:
        try:
            start = time.monotonic()
            redis_client.ping()
            latency_ms = round((time.monotonic() - start) * 1000, 2)
            data["redis"] = {"connected": True, "configured": True, "latency_ms": latency_ms}
        except Exception:
            current_app.logger.error("Admin health: redis check failed", exc_info=True)
            data["redis"] = {"connected": False, "configured": True, "error": "unreachable"}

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
    """
    Scheduled jobs and when each last ran.

    The job list and the last-run records come from shared state (the known
    job ids, and the outcome each execution writes to Redis), so this is the
    same whichever instance answers. Only `running` and `next_run_time`
    describe the answering instance's own APScheduler, which is off on an
    instance started with SCHEDULER_ENABLED=false; they are labelled
    accordingly (`instance_runs_scheduler`).
    """
    from scheduler import SCHEDULED_JOBS, last_job_run, scheduler

    local = {job.id: job for job in scheduler.get_jobs()} if scheduler.running else {}

    jobs = []
    for job_id, name in SCHEDULED_JOBS.items():
        job = local.get(job_id)
        jobs.append({
            "id": job_id,
            "name": name,
            "next_run_time": _iso_utc(job.next_run_time) if job and job.next_run_time else None,
            "trigger": str(job.trigger) if job else None,
            "last_run": last_job_run(job_id),
        })

    return jsonify({
        "status": "success",
        "data": {
            "running": scheduler.running,
            "instance_runs_scheduler": scheduler.running,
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
    """
    Run the denormalized-counter reconciliation now.

    Takes the same distributed lock as the scheduled job (scheduler.job_lock),
    so it cannot overlap a scheduled run, another admin's run or a double
    click, on this or any other instance. If the lock is held, or Redis is
    unreachable (the lock fails closed), the answer is 409 and nothing runs.
    """
    from scheduler import job_lock
    from services.reconciliation_service import reconcile_denormalized_counts

    with job_lock("counter_reconciliation") as lock:
        if not lock.acquired:
            return error_response(
                "Reconciliation is already running, or the lock service is unavailable. Try again shortly.",
                409,
            )
        report = reconcile_denormalized_counts()

    _audit(
        "reconciliation_run", current_user, counters_checked=report.counters_checked,
        drifts_found=len(report.drifts_found), corrected=report.corrected_count,
        alerted_only=report.alerted_only_count,
    )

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

from sqlalchemy import or_

from models import db, PostReport, MessageReport, UserWarning, User, Post, Message
from datetime import datetime
from services.audit_log import admin_audit
from services.post_service import enqueue_asset_cleanup
from services.moderation_service import delete_post_with_dependents, issue_warning, WARNING_SEVERITIES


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


RESOLVE_ACTIONS = ("no_action", "warning_issued", "content_removed")
MAX_REVIEW_NOTES = 2000
MAX_WARNING_DESCRIPTION = 2000
WARNING_RELATED_TYPES = ("post", "message")


_audit = admin_audit


def _report_subject(report, report_type, lookups):
    """(user_id, related_type, related_id) of the account a report is about:
    the post's author or the message's sender, from the snapshot when the
    content itself is already gone."""
    snapshot = report.content_snapshot or {}
    if report_type == "post":
        post = lookups["posts"].get(report.post_id)
        return (post.student_id if post else snapshot.get("author_id")), "post", report.post_id
    message = lookups["messages"].get(report.message_id)
    return (message.sender_id if message else snapshot.get("sender_id")), "message", report.message_id


@admin_bp.route("/moderation/reports/<report_type>/<int:report_id>/resolve", methods=["POST"])
@moderator_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def resolve_moderation_report(current_user, report_type, report_id):
    """
    Resolve a pending report, and carry out the action chosen.

    report_type: "post" | "message" (matches the "type" field each report in
    GET .../reports carries).

    Body: { "action_taken": "no_action" | "warning_issued" | "content_removed",
            "review_notes": "optional, max 2000 characters",
            "severity": "low" | "medium" | "high"   (warning_issued only, default low) }

    What each action does, in one transaction with the resolution itself:
      content_removed  post -> deleted (reports kept, detached, with their
                       snapshot); message -> hidden for everyone. Other
                       pending reports about the same content are closed
                       with the same decision.
      warning_issued   a UserWarning for the content's author/sender plus a
                       notification to them.
      no_action        nothing beyond closing the report.

    A report can be resolved once: the pending -> reviewed transition is a
    conditional UPDATE, so of two moderators (or a double click) acting at
    once exactly one wins and the other gets 409 with the winner's name,
    rather than silently overwriting the first decision.
    """
    if report_type not in ("post", "message"):
        return error_response("report_type must be 'post' or 'message'", 400)

    data = request.get_json(silent=True) or {}
    action_taken = (data.get("action_taken") or "").strip()
    review_notes = (data.get("review_notes") or "").strip() or None
    severity = (data.get("severity") or "low").strip()

    if action_taken not in RESOLVE_ACTIONS:
        return error_response(f"action_taken must be one of: {', '.join(RESOLVE_ACTIONS)}", 400)
    if review_notes and len(review_notes) > MAX_REVIEW_NOTES:
        return error_response(f"review_notes is too long ({MAX_REVIEW_NOTES} characters max)", 400)
    if severity not in WARNING_SEVERITIES:
        return error_response(f"severity must be one of: {', '.join(WARNING_SEVERITIES)}", 400)

    model = PostReport if report_type == "post" else MessageReport
    if db.session.get(model, report_id) is None:
        return error_response("Report not found", 404)

    try:
        now = datetime.utcnow()
        claimed = model.query.filter(
            model.id == report_id, model.status == "pending"
        ).update(
            {
                "status": "reviewed",
                "reviewed_by": current_user.id,
                "reviewed_at": now,
                "review_notes": review_notes,
                "action_taken": action_taken,
            },
            synchronize_session=False,
        )
        if not claimed:
            db.session.rollback()
            report = db.session.get(model, report_id)
            resolver = db.session.get(User, report.reviewed_by) if report.reviewed_by else None
            who = f" by {resolver.name or resolver.username}" if resolver else ""
            return error_response(f"This report was already resolved{who}", 409)

        db.session.refresh(db.session.get(model, report_id))
        report = db.session.get(model, report_id)
        lookups = _load_lookups([(report_type, report)])
        subject_id, related_type, related_id = _report_subject(report, report_type, lookups)
        warning = None
        cleanup_assets = []  # storage files to remove after the commit

        if action_taken == "warning_issued":
            subject = db.session.get(User, subject_id) if subject_id else None
            if subject is None:
                db.session.rollback()
                return error_response("The author of this content no longer exists, so there is nobody to warn", 409)
            if subject.role != "student":
                db.session.rollback()
                return error_response("Only student accounts can be warned", 400)
            warning, _ = issue_warning(
                user=subject, issued_by=current_user,
                reason=f"Content reported: {report.reason}"[:200], severity=severity,
                description=review_notes, related_type=related_type, related_id=related_id,
            )

        elif action_taken == "content_removed":
            content_id = related_id
            content_col = model.post_id if report_type == "post" else model.message_id
            if content_id is not None:
                # Close the other pending reports about the same content with
                # this decision, before a post delete detaches them.
                model.query.filter(
                    content_col == content_id, model.status == "pending", model.id != report_id
                ).update(
                    {
                        "status": "reviewed", "reviewed_by": current_user.id, "reviewed_at": now,
                        "action_taken": "content_removed",
                        "review_notes": f"Closed together with report #{report_id}",
                    },
                    synchronize_session=False,
                )
            if report_type == "post":
                post = lookups["posts"].get(report.post_id)
                if post:
                    cleanup_assets.extend(delete_post_with_dependents(post))
            else:
                message = lookups["messages"].get(report.message_id)
                if message and not message.is_deleted:
                    message.is_deleted = True

        db.session.commit()
        enqueue_asset_cleanup(cleanup_assets)
        _audit(
            "moderation_resolve", current_user, report_type=report_type, report_id=report_id,
            action=action_taken, content_id=related_id, warning_id=warning.id if warning else None,
        )

        db.session.expire_all()
        report = db.session.get(model, report_id)
        payload = _report_to_dict(report, report_type)
        if warning:
            payload["warning_id"] = warning.id
        return success_response("Report resolved", data=payload)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Resolve moderation report error: {str(e)}", exc_info=True)
        return error_response("Failed to resolve report", 500)


def _bad_int(value):
    """True unless value is a positive int (bool is rejected: True == 1)."""
    return isinstance(value, bool) or not isinstance(value, int) or value < 1


@admin_bp.route("/moderation/warnings", methods=["POST"])
@moderator_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def issue_warning_route(current_user):
    """
    Issue a warning to a student. The warned user is notified.

    Body: { "user_id": int, "reason": "<=200 chars", "severity": "low" | "medium" | "high",
            "description": "optional, <=2000 chars",
            "related_type": "post" | "message" (optional, requires related_id),
            "related_id": int (optional; must exist and belong to user_id),
            "expires_in_days": 1..365 (optional) }

    Only student accounts can be warned (so staff cannot warn themselves or
    each other). Repeating the same warning within a minute returns the
    existing one (200) instead of creating a duplicate.
    """
    data = request.get_json(silent=True) or {}
    user_id = data.get("user_id")
    reason = (data.get("reason") or "").strip()
    severity = (data.get("severity") or "low").strip()
    description = (data.get("description") or "").strip() or None
    related_type = (data.get("related_type") or "").strip() or None
    related_id = data.get("related_id")
    expires_in_days = data.get("expires_in_days")

    if _bad_int(user_id) or not reason:
        return error_response("user_id (a positive integer) and reason are required", 400)
    if len(reason) > 200:  # matches UserWarning.reason's db.String(200)
        return error_response("reason is too long (200 characters max)", 400)
    if severity not in WARNING_SEVERITIES:
        return error_response(f"severity must be one of: {', '.join(WARNING_SEVERITIES)}", 400)
    if description and len(description) > MAX_WARNING_DESCRIPTION:
        return error_response(f"description is too long ({MAX_WARNING_DESCRIPTION} characters max)", 400)
    if expires_in_days is not None and (_bad_int(expires_in_days) or expires_in_days > 365):
        return error_response("expires_in_days must be an integer from 1 to 365", 400)
    if (related_type is None) != (related_id is None):
        return error_response("related_type and related_id must be provided together", 400)
    if related_type is not None:
        if related_type not in WARNING_RELATED_TYPES:
            return error_response(f"related_type must be one of: {', '.join(WARNING_RELATED_TYPES)}", 400)
        if _bad_int(related_id):
            return error_response("related_id must be a positive integer", 400)

    try:
        user = db.session.get(User, user_id)
        if not user:
            return error_response("User not found", 404)
        if user.role != "student":
            return error_response("Only student accounts can be warned", 400)

        if related_type is not None:
            item = db.session.get(Post if related_type == "post" else Message, related_id)
            if item is None:
                return error_response("Related content not found", 404)
            owner_id = item.student_id if related_type == "post" else item.sender_id
            if owner_id != user.id:
                return error_response("The related content does not belong to this user", 400)

        warning, created = issue_warning(
            user=user, issued_by=current_user, reason=reason, severity=severity,
            description=description, related_type=related_type, related_id=related_id,
            expires_in_days=expires_in_days,
        )
        db.session.commit()
        if created:
            _audit("warning_issued", current_user, warning_id=warning.id, user_id=user.id,
                   severity=severity, related_type=related_type, related_id=related_id)

        return success_response("Warning issued" if created else "Warning already issued", data={
            "id": warning.id, "user_id": user.id, "severity": warning.severity,
            "issued_at": _iso_utc(warning.issued_at), "created": created,
        }), (201 if created else 200)
    except Exception as e:
        db.session.rollback()
        current_app.logger.error(f"Issue warning error: {str(e)}", exc_info=True)
        return error_response("Failed to issue warning", 500)


@admin_bp.route("/moderation/warnings/<int:user_id>", methods=["GET"])
@moderator_required
@limiter.limit(RateLimitTier.ADMIN, key_func=user_or_ip_key)
def get_user_warnings(current_user, user_id):
    """A user's warning history — useful context before issuing a new one.
    ?active=true limits it to warnings that are active and not expired."""
    user = db.session.get(User, user_id)
    if not user:
        return error_response("User not found", 404)

    now = datetime.utcnow()
    query = UserWarning.query.filter_by(user_id=user_id)
    if request.args.get("active", "").lower() in ("1", "true", "yes"):
        query = query.filter(
            UserWarning.is_active.is_(True),
            or_(UserWarning.expires_at.is_(None), UserWarning.expires_at > now),
        )
    warnings = query.order_by(UserWarning.issued_at.desc()).limit(200).all()

    return success_response("Warnings loaded", data={
        "user": {"id": user.id, "username": user.username, "name": user.name},
        "warnings": [{
            "id": w.id, "reason": w.reason, "description": w.description,
            "severity": w.severity, "issued_by": w.issued_by,
            "related_type": w.related_type, "related_id": w.related_id,
            "is_active": bool(w.is_active),
            "expired": bool(w.expires_at and w.expires_at <= now),
            "expires_at": _iso_utc(w.expires_at),
            "issued_at": _iso_utc(w.issued_at),
        } for w in warnings],
        "total": len(warnings),
    })
