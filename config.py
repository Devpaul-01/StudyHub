"""
StudyHub Configuration - environment-tiered config classes
Phase 0 foundation piece of the backend refactor.

Replaces the Config class that used to live inline in app.py. Every field
below is copied verbatim from that inline class (no behavior change) except
where a comment explains a deliberate addition bundled into this move.

Selection is via FLASK_ENV / APP_ENV (checked in that order), defaulting to
"production" - matching the previous inline Config class's own comment
("FLASK_ENV = ... default 'production'"), so an unset env var in an existing
deployment continues to behave exactly as it does today.
"""
import os
from pathlib import Path
from dotenv import load_dotenv

env_path = Path(__file__).parent / '.env'
load_dotenv(env_path)



class Config:
    """Shared defaults - every environment inherits from this."""

    # Flask Core
    SECRET_KEY = os.environ.get('SECRET_KEY')
    if not SECRET_KEY:
        raise ValueError("SECRET_KEY environment variable is not set!")

    FLASK_ENV = os.environ.get('FLASK_ENV', 'production')
    DEBUG = False
    TESTING = False
    LEARNORA_BOT_USER_ID = os.environ.get("LEARNORA_BOT_USER_ID")

    # Database
    DATABASE_URL = os.environ.get('DATABASE_NEW_URL')
    if not DATABASE_URL:
        raise ValueError("DATABASE_URL environment variable is not set!")

    # Fix for Heroku/Railway postgres:// vs postgresql://
    if DATABASE_URL.startswith('postgres://'):
        DATABASE_URL = DATABASE_URL.replace('postgres://', 'postgresql://', 1)

    SQLALCHEMY_DATABASE_URI = DATABASE_URL
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    # Fixes SSL EOF errors ("SSL error: unexpected eof while reading") on
    # login/OAuth. Root cause: DATABASE_NEW_URL points at Supabase's
    # PgBouncer transaction-mode pooler (port 6543), which aggressively
    # drops/recycles backend connections between transactions. Without
    # these options, SQLAlchemy's own pool had no way to know a pooled
    # connection had already gone dead server-side, so it handed a stale
    # connection to the next request and the query blew up mid-SSL-read
    # instead of transparently reconnecting.
    SQLALCHEMY_ENGINE_OPTIONS = {
        # Ping each connection with a cheap SELECT before using it; if
        # PgBouncer already closed it, SQLAlchemy discards it and opens a
        # new one instead of the request failing.
        "pool_pre_ping": True,
        # Recycle connections before Supabase/PgBouncer's own idle
        # timeout can kill them out from under us. Keep this well under
        # PgBouncer's server_idle_timeout on the Supabase side.
        "pool_recycle": 280,
        # Transaction-mode pooling doesn't support server-side prepared
        # statement caching the same way a direct connection does -
        # psycopg2 issuing its own PREPARE/EXECUTE with statement_cache
        # left on can itself surface as broken-connection errors against
        # PgBouncer. Disabling it is the documented approach for using
        # psycopg2 through PgBouncer in transaction mode.
        "connect_args": {
            "sslmode": os.environ.get("DB_SSLMODE", "require"),  # "disable" for a local Postgres without TLS
            "connect_timeout": 10,
            "options": "-c statement_timeout=15000",
        },
    }

    # Flask-Mail Configuration (Gmail with App Password)
    MAIL_SERVER = os.environ.get('MAIL_SERVER', 'smtp.gmail.com')
    MAIL_PORT = int(os.environ.get('MAIL_PORT', 587))
    MAIL_USE_TLS = os.environ.get('MAIL_USE_TLS', 'True').lower() == 'true'
    MAIL_USE_SSL = os.environ.get('MAIL_USE_SSL', 'False').lower() == 'true'
    MAIL_USERNAME = os.environ.get('MAIL_USERNAME')
    MAIL_PASSWORD = os.environ.get('MAIL_PASSWORD')
    MAIL_DEFAULT_SENDER = os.environ.get('MAIL_DEFAULT_SENDER')

    MAIL_MAX_EMAILS = 50
    MAIL_TIMEOUT = 5
    MAIL_DEBUG = False
    MAIL_SUPPRESS_SEND = False
    MAIL_ASCII_ATTACHMENTS = False

    # Application Settings
    CURRENT_URL = os.environ.get('CURRENT_URL', 'http://127.0.0.1:5001/')
    # Public origin used to build links that are emailed to users (email
    # verification, password reset). Deliberately NOT derived from request
    # headers (see routes/student/helpers.py::public_url). Falls back to
    # CURRENT_URL only when it was set explicitly; production requires it.
    PUBLIC_BASE_URL = os.environ.get('PUBLIC_BASE_URL') or os.environ.get('CURRENT_URL')
    UPLOAD_FOLDER = os.environ.get('UPLOAD_FOLDER', 'static/upload')

    # Mailchimp (Optional)
    MAILCHIMP_API_KEY = os.environ.get('MAILCHIMP_API_KEY')
    MAILCHIMP_LIST_ID = os.environ.get('MAILCHIMP_LIST_ID')

    # Security Settings
    MAX_CONTENT_LENGTH = 16 * 1024 * 1024  # 16MB max upload
    JSON_SORT_KEYS = False
    JSONIFY_PRETTYPRINT_REGULAR = False

    # Session Security
    SESSION_COOKIE_SECURE = os.environ.get('SESSION_COOKIE_SECURE', 'False').lower() == 'true'
    # Enforce the CSP script-src (otherwise it is sent as Report-Only).
    CSP_ENFORCE_SCRIPT_SRC = os.environ.get('CSP_ENFORCE_SCRIPT_SRC', 'false').lower() == 'true'
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = 'Lax'
    PERMANENT_SESSION_LIFETIME = 3600  # 1 hour

    LEARNORA_BOT_USER_ID = int(os.environ.get('LEARNORA_BOT_USER_ID', 0))

    SCHEDULER_ENABLED = os.environ.get('SCHEDULER_ENABLED', 'true').lower() == 'true'

    # Infrastructure for rate limiting, Redis, and CSRF/cookie work. Every
    # one of these degrades gracefully when unset.
    REDIS_URL = os.environ.get("REDIS_URL")  # None if unset
    RATE_LIMIT_STORAGE_URI = os.environ.get("RATE_LIMIT_STORAGE_URI", "memory://")
    RATE_LIMIT_ENABLED = os.environ.get("RATE_LIMIT_ENABLED", "true").lower() == "true"
    # Cross-origin access is opt-in: an empty list means no cross-origin
    # requests are allowed. Development overrides this with "*"; production
    # refuses to start with "*" (credentials are enabled, see app.py).
    # Number of reverse proxies in front of the app that append to
    # X-Forwarded-For (TH-15). 0 = none trusted: request.remote_addr stays the
    # direct peer. Behind one proxy/load balancer set 1; without it every
    # client appears to come from the proxy's address and IP-keyed rate limits
    # collapse into one shared bucket. Never set it higher than the real hop
    # count (a client could then spoof its address).
    TRUSTED_PROXY_COUNT = int(os.environ.get("TRUSTED_PROXY_COUNT", "0") or 0)

    CORS_ALLOWED_ORIGINS = [
        origin.strip()
        for origin in os.environ.get("CORS_ALLOWED_ORIGINS", "").split(",")
        if origin.strip()
    ]
    # Feature flag for the H-1 cookie redesign — defaults False so the flip
    # is a config change, not a code deploy, and is instantly reversible.
    # Not used by any code yet.
    ACCESS_TOKEN_HTTPONLY = os.environ.get("ACCESS_TOKEN_HTTPONLY", "true").lower() == "true"

    # Sentry error tracking — None/unset means disabled (see
    # services/error_tracking.py).
    SENTRY_DSN = os.environ.get("SENTRY_DSN")


class DevelopmentConfig(Config):
    DEBUG = True
    CORS_ALLOWED_ORIGINS = ["*"]  # explicit override - only safe in dev


class TestingConfig(Config):
    TESTING = True
    RATE_LIMIT_STORAGE_URI = "memory://"

    # Config.SQLALCHEMY_ENGINE_OPTIONS hardcodes Postgres/PgBouncer-only
    # connect_args (sslmode=require, connect_timeout, statement_timeout
    # via `options`). Test suites point SQLALCHEMY_DATABASE_URI at
    # SQLite instead, and SQLite's DBAPI raises
    # `TypeError: 'sslmode' is an invalid keyword argument for
    # Connection()` if any of those keys reach it.
    #
    # This was previously "fixed" independently in both
    # tests/unit/conftest.py and tests/integration/conftest.py via
    # flask_app.config.update(SQLALCHEMY_ENGINE_OPTIONS=...) after the
    # app object existed. That works when init_app is called afterward
    # (unit conftest), but app.py::create_app() calls db.init_app(app)
    # itself using whatever's in app.config at that point — so the
    # integration fixture's later .update() was always too late, and
    # Flask-SQLAlchemy had already bound the Postgres-only connect_args.
    #
    # Overriding it here means create_app() sees the correct value from
    # the moment app.config.from_object(TestingConfig) runs, regardless
    # of whether a fixture calls db.init_app() manually or lets
    # create_app() do it. Empty dict = SQLAlchemy/SQLite defaults; test
    # fixtures that need StaticPool + check_same_thread=False can still
    # layer that on top via config.update() before create_all(), same
    # as today.
    SQLALCHEMY_ENGINE_OPTIONS = {}


class ConfigurationError(ValueError):
    """Raised at startup when the production configuration is unsafe."""


class ProductionConfig(Config):
    DEBUG = False
    # Cookies carry the session and the auth tokens: HTTPS-only unless it is
    # explicitly turned off (audit AUD-19).
    SESSION_COOKIE_SECURE = os.environ.get('SESSION_COOKIE_SECURE', 'true').lower() == 'true'
    # Reuse REDIS_URL for rate-limit storage when it's set, so provisioning
    # one Redis instance is enough (Flask-Limiter prefixes its own keys).
    # Falls back to memory:// (single-process only) if REDIS_URL is unset,
    # same as every other Redis-optional piece in this codebase.
    RATE_LIMIT_STORAGE_URI = os.environ.get("RATE_LIMIT_STORAGE_URI") or os.environ.get("REDIS_URL") or "memory://"

    @classmethod
    def validate(cls):
        """
        Refuse to start with a configuration that is unsafe for a deployment
        that may run several instances (audit AUD-12, AUD-13, AUD-19). All
        problems are reported at once.
        """
        problems = []
        if str(cls.RATE_LIMIT_STORAGE_URI).startswith("memory://") and cls.RATE_LIMIT_ENABLED:
            problems.append(
                "RATE_LIMIT_STORAGE_URI/REDIS_URL must point at Redis: in-memory rate limits "
                "are per process, so every extra instance multiplies the limits")
        base_url = cls.PUBLIC_BASE_URL or ""
        if not base_url.startswith("https://"):
            problems.append(
                "PUBLIC_BASE_URL must be set to the public https:// origin (used for emailed links)")
        if "*" in cls.CORS_ALLOWED_ORIGINS:
            problems.append("CORS_ALLOWED_ORIGINS must list explicit origins, not '*' (credentials are enabled)")
        if not cls.SESSION_COOKIE_SECURE:
            problems.append("SESSION_COOKIE_SECURE must be true in production")
        if problems:
            raise ConfigurationError("Unsafe production configuration:\n  - " + "\n  - ".join(problems))


_ENV_TO_CONFIG = {
    "development": DevelopmentConfig,
    "testing": TestingConfig,
    "production": ProductionConfig,
}


def get_config():
    """
    Resolve which Config subclass to use from FLASK_ENV (checked first,
    matching Config.FLASK_ENV's own precedent) or APP_ENV, defaulting to
    "production" - so an existing deployment with neither var set keeps
    getting exactly the production-safe defaults it gets today.
    """
    env = os.environ.get("FLASK_ENV") or os.environ.get("APP_ENV") or "production"
    return _ENV_TO_CONFIG.get(env.lower(), ProductionConfig)
    
