# app.py - PRODUCTION READY VERSION WITH FLASK-MAIL + APScheduler
# ============================================================================
# IMPORTANT: Load environment variables FIRST before any other imports
# ============================================================================
from dotenv import load_dotenv
import os

# FIX: this MUST run before any local module is imported. Several modules
# (routes/student/auth.py in particular) read os.environ.get(...) at
# MODULE IMPORT TIME (to build the google_bp blueprint), not inside a
# function. If load_dotenv() runs after those imports, os.environ is still
# empty when auth.py executes, and GOOGLE_CLIENT_ID/GOOGLE_OAUTH_CLIENT_ID
# resolve to None -> Google OAuth blueprint gets client_id=None ->
# "Error 401: invalid_client" at the Google sign-in screen, even though
# the .env file itself is correct and Cloud Console is configured fine.
loaded = load_dotenv()

import random
import json

from flask import Flask, Response, render_template, request, jsonify, send_from_directory
from flask_cors import CORS
from flask_migrate import Migrate
from sqlalchemy import text
from services.websocket_messages import init_message_websocket
from services.websocket_threads import thread_ws_manager
from services.rate_limit_service import init_app as init_rate_limiter
from services.rate_limit_service import limiter, RateLimitTier, ip_key
from extensions import db, mail
from routes.student.helpers import (
    token_required, success_response, error_response
)
from config import get_config
from errors import AppError
from werkzeug.middleware.proxy_fix import ProxyFix


import logging
from routes.student import student_bp
from routes.student.auth import google_bp
from logging.handlers import RotatingFileHandler


# ============================================================================
# Logging: ExtraFormatter
# ============================================================================
# FIX: logger.info(..., extra={...}) attaches those fields to the LogRecord,
# but the default Formatter (and Flask's default logger config) never
# prints them — they were being silently discarded. This formatter appends
# any non-standard fields as JSON so extra={...} calls throughout the app
# (e.g. routes/student/posts/*.py's request_id/author_id/etc. debug logs)
# actually show up in output instead of only living in a message string.
_STANDARD_LOG_ATTRS = set(vars(logging.LogRecord('', 0, '', 0, '', (), None)).keys()) | {
    'message', 'asctime'
}


class ExtraFormatter(logging.Formatter):
    def format(self, record):
        base = super().format(record)
        extras = {
            k: v for k, v in record.__dict__.items()
            if k not in _STANDARD_LOG_ATTRS
        }
        if extras:
            try:
                extras_str = json.dumps(extras, default=str)
            except Exception:
                extras_str = str(extras)
            return f"{base} | {extras_str}"
        return base


# ============================================================================
# Configuration
# ============================================================================
# Phase 0 refactor: the Config class that used to be defined inline here now
# lives in config.py as a small hierarchy (Config / DevelopmentConfig /
# TestingConfig / ProductionConfig), selected via FLASK_ENV / APP_ENV. This
# is the fix for the previously-flagged "debug=True hardcoded in __main__
# contradicts Config.DEBUG=False" inconsistency (see the __main__ block
# below) — DEBUG now comes from whichever config tier is actually selected,
# not a hardcoded literal.
migrate = Migrate()


# ============================================================================
# Application Factory
# ============================================================================

def create_app(config_class=None):
    """Create and configure the Flask application"""
    config_class = config_class or get_config()
    validate_config = getattr(config_class, "validate", None)
    if callable(validate_config):
        validate_config()  # production: fail fast on unsafe settings (see config.py)
    app = Flask(__name__)
    app.config.from_object(config_class)
    if app.config.get("DEBUG") or app.config.get("TESTING"):
        # oauthlib insists on https for the OAuth callback; only relax that
        # for local development and tests, never in production (audit AUD-19).
        os.environ["OAUTHLIB_INSECURE_TRANSPORT"] = "1"
    # In create_app() or config.py
    app.config['PREFERRED_URL_SCHEME'] = 'https'
    app.wsgi_app = ProxyFix(
        app.wsgi_app,
        x_for=int(app.config.get("TRUSTED_PROXY_COUNT") or 0),
        x_proto=1,
        x_host=1,
        # The Vercel rewrite exposes this API under /api and sends
        # X-Forwarded-Prefix: /api so url_for(_external=True) (OAuth redirect URIs)
        # points at the public path. Absent header = no effect.
        x_prefix=1,
    )


    # Sentry — must run after app.config exists (reads SENTRY_DSN /
    # FLASK_ENV from it), and as early as possible so it can capture
    # failures during the rest of create_app() itself. Fail-open — see
    # services/error_tracking.py's own docstring; this call never raises.
    from services.error_tracking import init_app as init_sentry
    init_sentry(app)

    # Firebase Cloud Messaging (audit NOTIF-04). initialize() was deleted from
    # here in an earlier commit ("Update app.py"), which left every push a
    # silent no-op while the UI still offered the toggle. It runs in the web app
    # and, because worker.py also calls create_app(), in the worker that
    # actually delivers pushes. Fails open: without credentials it logs a
    # warning and push stays off (PushNotificationService.is_enabled()).
    from services.push_notifications import PushNotificationService
    PushNotificationService.initialize(app)

    # ========================================================================
    # CORS (AUDIT ENG-11)
    # ========================================================================
    # config.py already defined CORS_ALLOWED_ORIGINS but nothing actually
    # read it — flask-cors wasn't even a dependency. Confirmed with you
    # directly that no reverse proxy/CDN in front of this app handles CORS,
    # so it needs to be enforced here at the Flask layer.
    #
    # supports_credentials=True is REQUIRED, not optional: this app
    # authenticates via cookies (access_token/refresh_token/csrf_token, see
    # helpers.py::set_auth_cookies) rather than an Authorization header, so
    # a cross-origin frontend can't complete a request at all without the
    # browser being told it's allowed to send/receive those cookies.
    #
    # IMPORTANT — this makes CORS_ALLOWED_ORIGINS' default of ["*"]
    # actively broken for any deployment that isn't DevelopmentConfig's
    # explicit dev-only override: browsers reject the combination of
    # Access-Control-Allow-Credentials: true with a wildcard
    # Access-Control-Allow-Origin. supports_credentials=True + origins=["*"]
    # does not silently degrade to "CORS just doesn't work" — cross-origin
    # requests fail at the browser's own enforcement layer, before this
    # app's logic is even reached. CORS_ALLOWED_ORIGINS MUST be set to your
    # real frontend origin(s) (e.g. "https://app.studyhub.com") in any
    # environment where a cross-origin frontend needs to authenticate.
    #
    # NEW DEPENDENCY: flask-cors must be added to requirements.txt (or
    # whatever your dependency file is) — it was not previously a
    # dependency of this project, per the audit's own finding.
    CORS(
        app,
        origins=app.config.get("CORS_ALLOWED_ORIGINS", ["*"]),
        supports_credentials=True,
        max_age=600,                      # cache preflights for 10 minutes
        expose_headers=["Retry-After"],   # lets the SPA read rate-limit hints on direct calls
    )

    # Startup diagnostic (moved here from the old inline Config class body,
    # where it ran once per config subclass at import time rather than once
    # per actual app instance — same message, better-scoped side effect).
    #
    # AUDIT security-hygiene fix: no longer prints the actual MAIL_USERNAME
    # value. Low sensitivity as the audit itself notes (an email address,
    # not a secret), but this diagnostic runs on every create_app() call —
    # including under Gunicorn in production, not just direct `python
    # app.py` runs like the removed DATABASE_URL print above — so there's
    # no reason to print the value itself when confirming it's *set* is
    # all this diagnostic is actually for.
    if not app.config.get('MAIL_USERNAME') or not app.config.get('MAIL_PASSWORD'):
        print("⚠️  WARNING: Email credentials not configured!")
    else:
        print("✅ Email configured")
    
    # Initialize extensions
    db.init_app(app)
    mail.init_app(app)
    migrate.init_app(app, db)

    # Rate limiter — must init AFTER app.config is populated (config.from_object
    # above) since it reads RATE_LIMIT_STORAGE_URI/RATE_LIMIT_ENABLED from it.
    # Fails open if the storage backend (Redis) is unreachable at request time —
    # see services/rate_limit_service.py's module docstring.
    init_rate_limiter(app)
    
    # ========================================================================
    # HORIZONTAL SCALING (see 01-DESIGN-horizontal-scaling.md):
    # This app previously assumed a SINGLE process — WebSocket presence/
    # active-thread state, the per-user thread-message rate limit, and
    # scheduler job execution all lived in process-local memory with no
    # cross-instance coordination. That is no longer true for the three
    # items below, each now backed by Redis:
    #   - WebSocket presence (online/offline) and active-thread tracking
    #     -> services/presence_service.py
    #   - Thread-message rate limiting -> services/websocket_rate_limiter.py
    #     (RedisFixedWindowLimiter)
    #   - Scheduler job execution -> services/distributed_lock.py, wired
    #     into scheduler.py's three jobs (see that file's own docstring —
    #     the "Keep -w 1" constraint below is now obsolete as a result)
    # Two things are still explicitly OUT of this refactor's scope, left
    # exactly as in-process-only as before (see design doc §2 for why):
    #   - Typing-indicator dedup bookkeeping (TypingStatusManager) — stays
    #     local by design, not by omission; the actual broadcast already
    #     reaches every instance via message_queue regardless.
    #   - The Learnora multi-provider failover/cooldown state
    #     (services/ai_provider_service.py's MultiProviderManager) — out
    #     of the stated scope of this refactor, flagged in the design doc,
    #     not addressed here.
    # websocket_events.py (legacy, unused duplicate of the managers below)
    # has been deleted.
    # WebSocket Initialization (CRITICAL - must be in correct order)
    # ========================================================================
    # Step 1: Initialize base message WebSocket (creates socketio instance).
    #         Uses async_mode='threading' + simple-websocket (Python 3.13 safe).
    #         Install dep: pip install simple-websocket
    #         Also wires message_queue=REDIS_URL into the SocketIO
    #         constructor (see websocket_messages.py::init_app) — this is
    #         what makes emit(..., room=X) calls reach clients connected
    #         to OTHER application instances, not just this one.
    socketio = init_message_websocket(app)
    
    # Step 2: Initialize thread WebSocket handlers using the same socketio instance.
    #         This MUST happen BEFORE the server starts.
    thread_ws_manager.init_socketio(app, socketio)
    
    # ========================================================================
    # Logging Configuration
    # ========================================================================
    # FIX: this used to be gated behind `if not app.debug and not app.testing`,
    # so in local/dev runs (app.debug=True) NONE of this ever executed —
    # app.logger fell back to Flask's default handler, which is WARNING+
    # only and has no formatter that prints extra={...} fields. That's why
    # INFO/DEBUG logs and extra fields (request_id, author_id, etc. from
    # routes like posts/feed) were invisible. Logging config now always
    # runs, in every environment.
    #
    # Console handler — always attached, so `flask run` / `python app.py`
    # show everything live in the terminal, not just what ends up in the
    # log file.
    console_handler = logging.StreamHandler()
    console_handler.setLevel(logging.DEBUG)
    console_handler.setFormatter(ExtraFormatter(
        '%(asctime)s %(levelname)s: %(message)s'
    ))
    app.logger.handlers = [console_handler]
    app.logger.propagate = False

    # File handler — kept for production/persistent logs, now also uses
    # ExtraFormatter so extra={...} fields land in the log file too, and
    # no longer gated behind app.debug/app.testing.
    if not os.path.exists('logs'):
        os.mkdir('logs')

    file_handler = RotatingFileHandler(
        'logs/studyhub.log',
        maxBytes=10240000,  # 10MB
        backupCount=10
    )
    file_handler.setFormatter(ExtraFormatter(
        '%(asctime)s %(levelname)s: %(message)s [in %(pathname)s:%(lineno)d]'
    ))
    file_handler.setLevel(logging.DEBUG)
    app.logger.addHandler(file_handler)

    # DEBUG so all log types (debug/info/warning/error) are shown, not just
    # info+. Dial back to logging.INFO once you're done chasing the bug —
    # DEBUG is chatty (per-post assembly logs, query timings, etc.) and not
    # meant to stay on indefinitely in production.
    app.logger.setLevel(logging.DEBUG)
    app.logger.info('StudyHub startup')
    
    # ========================================================================
    # Error Handlers
    # ========================================================================

    @app.errorhandler(AppError)
    def handle_app_error(err):
        """
        Centralized handler for the new typed-exception hierarchy (errors.py).
        Produces the exact same {"status": "error", "message": ...} response
        shape the rest of the app already returns via error_response(), so
        no API contract changes for any existing caller — this just gives
        services/routes a `raise SomeError(...)` alternative to manually
        building that dict inline.
        """
        if err.status_code >= 500:
            app.logger.error(f"{type(err).__name__}: {err}", exc_info=True)
            try:
                import sentry_sdk
                sentry_sdk.capture_exception(err)
            except Exception:
                pass
        payload = {"status": "error", "message": str(err)}
        if err.details:
            payload["errors"] = err.details
        return jsonify(payload), err.status_code

    @app.errorhandler(400)
    def bad_request(error):
        app.logger.error(f"400 Bad Request: {error}")
        return jsonify({
            "status": "error",
            "message": "Bad request - Invalid data format"
        }), 400
    
    @app.errorhandler(404)
    def not_found(error):
        return jsonify({
            "status": "error",
            "message": "Resource not found"
        }), 404
    
    @app.errorhandler(500)
    def internal_error(error):
        app.logger.error(f"500 Internal Error: {error}")
        try:
            import sentry_sdk
            sentry_sdk.capture_exception(error)
        except Exception:
            pass  # never let Sentry capture itself become the source of a second error
        db.session.rollback()
        return jsonify({
            "status": "error",
            "message": "Internal server error"
        }), 500
    
    # ========================================================================
    # Security Headers
    # ========================================================================
    
    @app.after_request
    def set_security_headers(response):
        """Add security headers to all responses.

        FIX: Guard against WebSocket upgrade requests. When async_mode='threading'
        is used, the after_request hook fires on WebSocket connections too.
        Trying to set headers on an already-upgraded connection causes:
            AssertionError: write() before start_response
        """
        # Skip header injection for WebSocket upgrade connections
        if request.environ.get('wsgi.websocket'):
            return response

        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['X-XSS-Protection'] = '1; mode=block'
        # Content-Security-Policy.
        # Enforced: directives that can't break existing pages (no plugins,
        # no <base> hijacking, no framing, forms only to ourselves).
        # Report-only: a script policy without 'unsafe-inline', so violations
        # show up in the browser console / report endpoint before it is
        # enforced (several templates still use inline <script> blocks and
        # the Tailwind CDN). Set CSP_ENFORCE_SCRIPT_SRC=1 once clean.
        script_src = (
            "script-src 'self' https://cdnjs.cloudflare.com "
            "https://cdn.tailwindcss.com https://cdn.socket.io"
        )
        base_policy = (
            "object-src 'none'; base-uri 'self'; frame-ancestors 'none'; "
            "form-action 'self'"
        )
        if app.config.get('CSP_ENFORCE_SCRIPT_SRC'):
            response.headers['Content-Security-Policy'] = f"{base_policy}; {script_src}"
        else:
            response.headers['Content-Security-Policy'] = base_policy
            response.headers['Content-Security-Policy-Report-Only'] = (
                f"{base_policy}; {script_src}"
            )

        # Only set HSTS in production with HTTPS
        if not app.debug and app.config.get('SESSION_COOKIE_SECURE'):
            response.headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains'
        
        return response
    
    # ========================================================================
    # Request Logging
    # ========================================================================
    
    @app.before_request
    def log_request():
        """Log important requests without exposing sensitive data"""
        if request.method in ['POST', 'PUT', 'DELETE']:
            # Log the route TEMPLATE (e.g. /student/verify-email/<token>), never the
            # concrete path: paths carry single-use tokens and email addresses
            # (audit AUD-14).
            route = request.url_rule.rule if request.url_rule else "(unmatched)"
            app.logger.info(f"{request.method} {route} from {request.remote_addr}")
    
    # ========================================================================
    # Register Blueprints
    # ========================================================================
    
    
    app.register_blueprint(google_bp, url_prefix='/google')
    app.register_blueprint(student_bp)

    from routes.admin import admin_bp
    app.register_blueprint(admin_bp)

    # ========================================================================
    # AI Provider Model Discovery (Document 1 §5 / services/ai_provider_service.py
    # module docstring's "Import-time network call fix")
    # ========================================================================
    # services/ai_provider_service.py's MultiProviderManager deliberately no
    # longer starts its background model-discovery thread from __init__ (that
    # used to fire a live network call the moment the module was imported,
    # which broke importing/unit-testing it without network access). The
    # module's own docstring states this explicit call is what replaces that:
    # "app.py's create_app() must call provider_manager.warm_model_discovery()
    # explicitly once, after blueprint registration" — this was never actually
    # wired up, so discovery never ran and every provider silently stayed on
    # its static, hardcoded priority model list forever (ARCHITECTURE.md §11.4
    # already documented the intended behavior; this is the missing wiring).
    #
    # Gated on TESTING: TestingConfig sets TESTING=True as a class attribute,
    # already applied above via app.config.from_object(config_class), so this
    # correctly skips in both the unit suite (which never calls create_app()
    # at all) and the integration suite (which does call the real create_app()
    # against TestingConfig) — avoiding exactly the "background thread making
    # live provider HTTP calls during a test run with no network access"
    # problem this whole explicit-call design was introduced to avoid.
    if not app.config.get('TESTING', False):
        from services.ai_provider_service import provider_manager
        provider_manager.warm_model_discovery()

    # ========================================================================
    # Badge definitions
    #
    # The badges table is data, not schema: nothing else ever inserted the
    # BADGE_DEFINITIONS rows, so a fresh deployment had no badges and every
    # award silently did nothing. seed_badges() is an idempotent,
    # race-tolerant upsert (several gunicorn workers may boot at once), so
    # it runs on every non-test startup; `flask seed-badges` runs it on
    # demand (e.g. after editing BADGE_DEFINITIONS). Set
    # SEED_BADGES_ON_STARTUP=false to opt out of the startup run.
    # ========================================================================
    @app.cli.command("seed-badges")
    def seed_badges_command():
        """Create/refresh the badge definitions (idempotent)."""
        from services.badge_service import seed_badges
        counts = seed_badges()
        print(f"Badges seeded: {counts}")

    if (
        not app.config.get('TESTING', False)
        and os.environ.get("SEED_BADGES_ON_STARTUP", "true").lower() not in ("0", "false", "no")
    ):
        with app.app_context():
            try:
                from services.badge_service import seed_badges
                seed_badges()
            except Exception:
                # Never block boot on this (e.g. tables not created yet).
                db.session.rollback()
                app.logger.warning(
                    "Badge seeding skipped at startup -- run `flask seed-badges` "
                    "once the database schema exists", exc_info=True)

    # ========================================================================
    # Routes
    # ========================================================================
    
    @app.route("/")
    def home():
        """Landing page"""
        return render_template("index.html")

    # Batch 5: Firebase's service worker must be served from the site
    # root (or carry a Service-Worker-Allowed header) to be allowed to
    # control pages outside its own directory — a worker served from the
    # default /static/... path would only ever have scope over
    # /static/*, which is useless for showing notifications while the
    # user is on any other page. Flask's default static handler can't
    # serve a file at the bare root path, so this is a small dedicated
    # route rather than a change to the app's static folder config.
    @app.route("/firebase-messaging-sw.js")
    def firebase_messaging_sw():
        # The config comes from the environment (services/push_config.py); when
        # push is not configured there is nothing to register, so 404.
        from services import push_config
        config = push_config.web_push_config()
        if config is None:
            return ("", 404)
        with open(os.path.join(app.static_folder, "firebase-messaging-sw.js"), encoding="utf-8") as f:
            source = push_config.render_service_worker(f.read(), config)
        response = Response(source, mimetype="application/javascript")
        # The browser re-checks the worker file on every page load anyway; make
        # sure no intermediary serves a stale copy after a config change.
        response.headers["Cache-Control"] = "no-cache"
        return response

    @app.context_processor
    def inject_push_config():
        from services import push_config
        return {"push_web_config": push_config.web_push_config()}

    @app.route("/api/track-visit", methods=["POST"])
    @limiter.limit(RateLimitTier.BURST_OK, key_func=ip_key)
    def track_visit():
        """Log/upsert a visitor by IP for basic traffic tracking.

        Public, unauthenticated endpoint — fired from index.html on page
        load before any login happens. Upserts into visitor_logs keyed on
        ip_address: first visit inserts a row, repeat visits from the same
        IP bump visit_count and last_seen_at instead of duplicating.

        Audit fix: this used to have no rate limiting at all (the
        docstring flagged it as a known, unresolved risk — "consider
        wiring it in before relying on this in production"). BURST_OK
        (60/minute, matching rate_limit_service.py's own description of
        that tier as "cheap, frequently-polled" / "low-risk
        high-frequency actions") fits a public, unauthenticated,
        idempotent-per-IP upsert fired once per page load better than
        WRITE_HEAVY would -- this isn't a user-authored write with
        moderation/spam concerns, it's closer in risk shape to the other
        BURST_OK-tier actions. Keyed by IP (ip_key), not user_or_ip_key,
        since this fires before any login/JWT exists.
        """
        ip = request.headers.get('X-Forwarded-For', request.remote_addr)
        if ip and ',' in ip:
            ip = ip.split(',')[0].strip()  # first entry = real client IP

        user_agent = request.headers.get('User-Agent')
        referrer = request.headers.get('Referer')

        try:
            db.session.execute(text("""
                insert into visitor_logs (ip_address, user_agent, referrer)
                values (:ip, :ua, :ref)
                on conflict (ip_address)
                do update set last_seen_at = now(), visit_count = visitor_logs.visit_count + 1
            """), {"ip": ip, "ua": user_agent, "ref": referrer})
            db.session.commit()
        except Exception as e:
            db.session.rollback()
            app.logger.error(f"track_visit failed: {e}")
            return jsonify({"status": "error", "message": "Could not log visit"}), 500

        return jsonify({"status": "success"}), 200

    @app.route("/health")
    def health_check():
        """
        Unauthenticated liveness/readiness check for load balancers and
        uptime monitors: database reachability and whether this instance
        runs the scheduler. Configuration (mail server, email setup) and the
        scheduled job list are not exposed here; the admin panel
        (/admin/health, /admin/scheduler) has them behind a login.
        """
        try:
            db.session.execute(text('SELECT 1'))

            from scheduler import scheduler

            return jsonify({
                "status":    "healthy",
                "database":  "connected",
                "scheduler": {"running": scheduler.running},
            }), 200

        except Exception as e:
            db.session.rollback()
            app.logger.error(f"Health check failed: {e}")
            return jsonify({
                "status":   "unhealthy",
                "database": "disconnected",
            }), 500

    @app.route("/robots.txt")
    def robots():
        """Robots.txt for search engines"""
        return """User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/
Disallow: /student/profile/
""", 200, {'Content-Type': 'text/plain'}
    
    # ========================================================================
    # Shell Context
    # ========================================================================
    
    @app.shell_context_processor
    def make_shell_context():
        """Add database and models to Flask shell"""
        from models import User, WaitlistSignup, Post, Comment
        return {
            'db':             db,
            'User':           User,
            'WaitlistSignup': WaitlistSignup,
            'Post':           Post,
            'Comment':        Comment,
        }

    # ========================================================================
    # Scheduler Initialization
    # ========================================================================
    # Placed LAST in create_app() so the scheduler only starts after all
    # extensions, blueprints, and DB models are fully registered.
    #
    # Guard: SCHEDULER_ENABLED env var (default: true).
    # Set SCHEDULER_ENABLED=false in staging or multi-worker setups.
    # ========================================================================
    if app.config.get('SCHEDULER_ENABLED', True):
        from scheduler import init_scheduler
        init_scheduler(app)
    else:
        app.logger.info("[Scheduler] Disabled via SCHEDULER_ENABLED=false")

    return app, socketio  # Return both app and socketio for proper initialization


# ============================================================================
# Application Instance
# ============================================================================

# Create app and socketio using the factory
app, socketio = create_app()


# ============================================================================
# Run Application
# ============================================================================

if __name__ == "__main__":
    port = int(os.environ.get('PORT', 5001))
    host = "0.0.0.0"

    # ── Scheduler status line for startup banner ───────────────────────────────
    from scheduler import scheduler as _sched
    sched_status = "✅ Running" if _sched.running else "❌ Not started"
    sched_jobs   = len(_sched.get_jobs()) if _sched.running else 0
    next_runs    = ""
    if _sched.running:
        lines = [
            f"    • {j.name}: {j.next_run_time.strftime('%a %Y-%m-%d %H:%M UTC')}"
            for j in _sched.get_jobs()
            if j.next_run_time
        ]
        next_runs = "\n" + "\n".join(lines)
    print("Loaded:", loaded)
    # AUDIT security-hygiene fix: removed `print("DATABASE_URL:",
    # os.getenv("DATABASE_URL"))` — this printed the raw connection
    # string, including any embedded DB password, to stdout on every
    # `python app.py` direct run. Gunicorn (the actual production entry
    # point) never executes this __main__ block, so production risk was
    # already low, but this is exactly the kind of line that ends up in a
    # terminal recording, shell history, or CI log if a `python app.py`
    # smoke-test step is ever added — removed rather than redacted, since
    # `loaded` above already confirms .env loaded without needing to
    # expose any part of the connection string.



    print("\n" + "="*60)
    print("🚀 StudyHub Starting...")
    print("="*60)
    print(f"📧 Email:            {'✅ Configured' if os.environ.get('MAIL_USERNAME') else '❌ Not configured'}")
    # In auth.py, after google_bp is defined:
    # AUDIT security-hygiene fix (extending the same reasoning as the
    # removed DATABASE_URL print above to this line, which the audit's
    # single quoted example didn't name explicitly but is the identical
    # exposure — DATABASE_NEW_URL is the same underlying connection
    # string config.py's Config class reads via
    # DATABASE_URL = os.environ.get('DATABASE_NEW_URL'), potentially
    # including an embedded DB password): no longer prints the raw value.
    
    
    print(f"🗄️  Database:         {'✅ Configured' if os.environ.get('DATABASE_NEW_URL') else '❌ Not configured'}")
    print(f"🔑 Secret Key:       {'✅ Set' if os.environ.get('SECRET_KEY') else '❌ Missing'}")
    print(f"🌐 WebSocket:        threading + simple-websocket (Python 3.13 compatible)")
    print(f"💬 Thread WebSocket: {'✅ Initialized' if thread_ws_manager.socketio else '❌ Not initialized'}")
    print(f"⏰ Scheduler:        {sched_status} ({sched_jobs} job(s)){next_runs}")
    print("="*60)
    print(f"🔗 Server running on: http://{host}:{port}")
    print(f"🔗 Local access:      http://127.0.0.1:{port}")
    print(f"🔗 Network access:    http://localhost:{port}")
    print("="*60 + "\n")
    
    # Create database tables if they don't exist
    with app.app_context():
        db.create_all()
        print("✅ Database tables created/verified\n")
    
    # Run with SocketIO (socketio already has all handlers registered)
    # NOTE: use_reloader=False is required — prevents scheduler double-start
    #       and avoids the threading WebSocket handler being registered twice.
    # Phase 0 fix: debug is now sourced from the environment-tiered config
    # (config.py) instead of a hardcoded True that contradicted
    # Config.DEBUG=False in every other context.
    # Newer Flask-SocketIO (threading async_mode) delegates to Werkzeug's
    # dev server under the hood, and Werkzeug now refuses to run at all
    # unless allow_unsafe_werkzeug=True is passed explicitly — this is
    # what was raising "RuntimeError: The Werkzeug web server is not
    # designed to run in production." on every `python app.py` start.
    # This code path only runs under `if __name__ == "__main__"` — i.e.
    # local/dev runs — never under Gunicorn (see Production Entry Point
    # section below), so it's safe to unblock it here rather than in
    # config.py.
    socketio.run(
        app,
        debug=app.config.get("DEBUG", False),
        host=host,
        port=port,
        use_reloader=False,
        allow_unsafe_werkzeug=True,
    )


# ============================================================================
# Production Entry Point (for Gunicorn)
# ============================================================================
# In production (Gunicorn), the 'app' and 'socketio' variables are already
# created at module level. The WebSocket handlers are already registered
# because create_app() ran when the module loaded.
#
# Run with threading mode (no special worker class needed):
#   gunicorn -w N app:app
#
# HORIZONTAL SCALING (see 01-DESIGN-horizontal-scaling.md §7.4): N can now
# be greater than 1, and SCHEDULER_ENABLED=true is safe to leave on for
# every worker/instance simultaneously. This was NOT true before this
# refactor — the warning below used to require -w 1 specifically because
# APScheduler's BackgroundScheduler had no cross-process coordination, so
# every worker independently running scheduler.py would fire the exact
# same job on the exact same cron tick, producing duplicate leaderboard
# snapshots (and, less dangerously but still wastefully, duplicate
# reconciliation scans). scheduler.py's three jobs are now each wrapped in
# a Redis distributed lock (services/distributed_lock.py) — on any given
# tick, every scheduler-enabled worker attempts the lock, exactly one
# wins and runs the job, the rest log a skip and return immediately. Cron
# schedules and job bodies are unchanged; only the "can more than one
# instance safely have SCHEDULER_ENABLED=true" answer changed, from no to
# yes.
#
# WebSocket cross-instance delivery for N > 1 additionally requires
# REDIS_URL to be set in the environment (see websocket_messages.py::
# init_app) — without it, WebSocket events won't cross worker/instance
# boundaries (a loud [WS_MESSAGE_QUEUE_DISABLED] warning is logged at
# startup if this is missed), even though the scheduler-lock behavior
# above works either way (it only ever needed Redis for the lock itself,
# which fails closed — see distributed_lock.py — rather than silently
# degrading).
#
# It remains fine to disable the scheduler on a specific dyno/container if
# you'd rather not have every instance participate in the lock race at all
# (e.g. a pure web-traffic replica with no interest in running background
# jobs):
#   SCHEDULER_ENABLED=false gunicorn -w N app:app
# This is now an operational choice, not a correctness requirement — with
# SCHEDULER_ENABLED=true everywhere, the lock still guarantees exactly one
# execution per tick regardless of how many instances are enabled.
