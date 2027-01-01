"""
StudyHub - Complete Merged Database Models
Combines all model files with no duplicates.

Changes vs original (Alembic will auto-detect these):
  - ThreadMessage: added `status` VARCHAR(20) NOT NULL DEFAULT 'sent'
  - ThreadMessage: added `ai_personality` VARCHAR(50) NULL
  - ThreadMessageReadReceipt: new table for per-user read receipts
  - ThreadMeetingNote: new table for AI-generated meeting notes
  - Thread: avatar column was already present — no change needed
  - Thread: added `meeting_notes` relationship
"""

import datetime
from enum import Enum
from flask_login import UserMixin
from sqlalchemy.ext.mutable import MutableDict, MutableList 
from sqlalchemy import text as sa_text
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import validates
from extensions import db
from services.time_utils import utc_today

# ============================================================================
# JSONB MIGRATION
#
# Post.tags / User.skills move from plain db.JSON to a dialect-conditional
# JSONB: postgresql.JSONB in production, ordinary db.JSON everywhere else
# (SQLite local dev in particular). db.JSON().with_variant(postgresql.JSONB,
# "postgresql") is what makes this work unchanged in both environments —
# SQLite keeps working exactly as it does today; Postgres gets binary
# JSONB storage plus the ability to add GIN indexes for containment
# queries (see the GIN indexes added in each model's __table_args__ below).
#
# NOTE: editing this file alone does not change any already-deployed
# database's actual on-disk column type or add any index — an Alembic
# autogenerate (or equivalent manual DDL) still has to run against a real
# database for any of this to take effect there. JSON -> JSONB in
# particular is a full column rewrite on Postgres and needs a maintenance
# window, not a routine autogenerate-and-apply.
# ============================================================================

JSONB_VARIANT = db.JSON().with_variant(postgresql.JSONB, "postgresql")

# ============================================================================
# STATUS ENUMS
#
# db.Enum(..., native_enum=False) at the SQLAlchemy level rather than a raw
# CheckConstraint string — this gets Python-side validation for free
# (assigning an invalid value raises immediately in the application,
# before it ever reaches the database) in addition to the database-level
# CHECK constraint that native_enum=False still generates.
#
# native_enum=False is deliberate: stores as VARCHAR + CHECK constraint
# rather than a native Postgres ENUM type, since native Postgres enums
# require an awkward `ALTER TYPE ... ADD VALUE` migration every time a
# new status value is added — exactly the kind of migration friction that
# discourages evolving a status set later. A CHECK-constraint-backed enum
# is altered with an ordinary `ALTER TABLE ... DROP/ADD CONSTRAINT`.
# ============================================================================

class MessageDeliveryStatus(str, Enum):
    """
    Consolidates what used to be two byte-for-byte identical enums
    (MessageStatus for Message.status, ThreadMessageStatus for
    ThreadMessage.status) into one shared enum. Confirmed safe to merge:
    neither old name was referenced outside this definition — every
    route/service/websocket file sets .status via plain string literals
    ("sent"/"delivered"/"read"), so this is a values-preserving rename,
    not a behavior change.
    """
    SENT      = "sent"
    DELIVERED = "delivered"
    READ      = "read"


class ConnectionStatus(str, Enum):
    PENDING  = "pending"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    BLOCKED  = "blocked"


class ThreadJoinRequestStatus(str, Enum):
    PENDING  = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    INVITED  = "invited"
    REMOVED  = "removed"   # removed by a moderator: must be re-approved to rejoin


class HomeworkSubmissionStatus(str, Enum):
    PENDING    = "pending"
    ACCEPTED   = "accepted"
    SUBMITTED  = "submitted"   # helper has submitted a solution
    REVIEWED   = "reviewed"    # requester has given feedback on it
    COMPLETED  = "completed"
    DECLINED   = "declined"
    CANCELLED  = "cancelled"


# ThreadMessageStatus removed — was byte-for-byte identical to the old
# MessageStatus (now MessageDeliveryStatus above). Both ThreadMessage.status
# and Message.status now reference the single shared enum.

# ============================================================================
# CORE USER MODELS
# ============================================================================

class LeaderboardSnapshot(db.Model):
    __tablename__ = "leaderboard_snapshots"

    id              = db.Column(db.Integer, primary_key=True)
    user_id         = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    snapshot_type   = db.Column(db.String(20), nullable=False, default="weekly")  # "weekly" | "monthly"
    global_rank     = db.Column(db.Integer, nullable=True)
    department_rank = db.Column(db.Integer, nullable=True)
    score           = db.Column(db.Integer, nullable=False, default=0)  # User.reputation at snapshot time
    created_at      = db.Column(db.DateTime, nullable=False, default=datetime.datetime.utcnow)
    # UTC calendar day of the snapshot. Together with (user_id, snapshot_type)
    # it is unique, which is what makes take_snapshot() idempotent even when
    # two workers run it at once.
    snapshot_date   = db.Column(
        db.Date, nullable=False,
        default=lambda ctx: (
            ctx.get_current_parameters().get("created_at") or datetime.datetime.utcnow()
        ).date(),
    )

    user = db.relationship("User", backref="leaderboard_snapshots")

    __table_args__ = (
        db.Index("idx_lb_snap_type_date",       "snapshot_type", "created_at"),
        db.Index("idx_lb_snap_rank",            "global_rank"),
        db.Index("idx_lb_snap_user_type_date",  "user_id", "snapshot_type", "created_at"),
        db.Index("uq_lb_snap_user_type_day",    "user_id", "snapshot_type", "snapshot_date", unique=True),
    )

    def __repr__(self):
        return f"<LeaderboardSnapshot {self.id}: User {self.user_id} rank={self.global_rank} ({self.snapshot_type})>"

    def to_dict(self):
        return {
            "id":              self.id,
            "user_id":         self.user_id,
            "snapshot_type":   self.snapshot_type,
            "global_rank":     self.global_rank,
            "department_rank": self.department_rank,
            "score":           self.score,
            "created_at":      self.created_at.isoformat() if self.created_at else None,
        }


class ActivityFeed(db.Model):
    """
    Activity feed for homework-related activities.
    Stores recent activities from connections (expires after 24 hours).
    """
    __tablename__ = 'activity_feed'

    id            = db.Column(db.Integer, primary_key=True)
    user_id       = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    activity_type = db.Column(db.String(50), nullable=False)
    activity_data = db.Column(db.JSON, nullable=True)
    created_at    = db.Column(db.DateTime, nullable=False, default=datetime.datetime.utcnow)
    expires_at    = db.Column(db.DateTime, nullable=False)

    user = db.relationship('User', backref='activities')

    __table_args__ = (
        db.Index('idx_activity_user_id',    'user_id'),
        db.Index('idx_activity_type',       'activity_type'),
        db.Index('idx_activity_created_at', 'created_at'),
        db.Index('idx_activity_expires_at', 'expires_at'),
    )

    def __repr__(self):
        return f'<ActivityFeed {self.id}: {self.activity_type} by User {self.user_id}>'

    def to_dict(self):
        return {
            'id':            self.id,
            'user_id':       self.user_id,
            'activity_type': self.activity_type,
            'activity_data': self.activity_data,
            'created_at':    self.created_at.isoformat() if self.created_at else None,
            'expires_at':    self.expires_at.isoformat() if self.expires_at else None,
        }


# ============================================================================
# WEEKLY CHAMPION MODEL
# ============================================================================

class WeeklyChampion(db.Model):
    """
    Weekly champions for homework help.
    Stores top helpers by subject, overall, and speed.
    """
    __tablename__ = 'weekly_champions'

    id                        = db.Column(db.Integer, primary_key=True)
    user_id                   = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    subject                   = db.Column(db.String(100), nullable=True)
    help_count                = db.Column(db.Integer, nullable=False, default=0)
    week_start                = db.Column(db.Date, nullable=False)
    week_end                  = db.Column(db.Date, nullable=False)
    avg_response_time_minutes = db.Column(db.String(50), nullable=True)
    champion_type             = db.Column(db.String(50), nullable=False)
    created_at                = db.Column(db.DateTime, nullable=False, default=datetime.datetime.utcnow)

    user = db.relationship('User', backref='championships')

    __table_args__ = (
        db.Index('idx_champion_user_id', 'user_id'),
        db.Index('idx_champion_week',    'week_start', 'week_end'),
        db.Index('idx_champion_type',    'champion_type'),
        db.Index('idx_champion_subject', 'subject'),
    )

    def __repr__(self):
        return f'<WeeklyChampion {self.id}: User {self.user_id} - {self.champion_type}>'

    def to_dict(self):
        return {
            'id':           self.id,
            'user_id':      self.user_id,
            'user_name':    self.user.name if self.user else None,
            'user_avatar':  self.user.avatar_url if self.user else None,
            'subject':      self.subject,
            'help_count':   self.help_count,
            'week_start':   self.week_start.isoformat() if self.week_start else None,
            'week_end':     self.week_end.isoformat() if self.week_end else None,
            'champion_type':self.champion_type,
            'created_at':   self.created_at.isoformat() if self.created_at else None,
        }


class HelpRequest(db.Model):
    __tablename__ = "help_requests"

    id             = db.Column(db.Integer, primary_key=True)
    requester_id   = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    subject        = db.Column(db.String(100), nullable=False)
    message        = db.Column(db.String(300))
    status         = db.Column(db.String(20), default="active")
    # DEPRECATED (audit CON-24): written but never read. Kept for one release.
    broadcast_sent = db.Column(db.Boolean, default=False)
    # DEPRECATED (audit CON-16): replaced by the help_request_volunteers table
    # (atomic, unique per user). Kept read-only for one release; the migration
    # back-fills the new table from this column.
    volunteers     = db.Column(MutableList.as_mutable(db.JSON), default=list)
    created_at     = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    expires_at     = db.Column(db.DateTime)

    requester = db.relationship("User", foreign_keys=[requester_id])
    volunteer_rows = db.relationship(
        "HelpRequestVolunteer",
        back_populates="help_request",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="HelpRequestVolunteer.id",
    )

    # Audit CON-17: at most ONE active help request per user, enforced by the
    # database (partial unique index) so two concurrent broadcasts can't both
    # stay active.
    __table_args__ = (
        db.Index(
            "uq_help_requests_one_active_per_user",
            "requester_id",
            unique=True,
            postgresql_where=db.text("status = 'active'"),
            sqlite_where=db.text("status = 'active'"),
        ),
    )

    def is_expired(self):
        return datetime.datetime.utcnow() > self.expires_at if self.expires_at else False

    def __repr__(self):
        return f"<HelpRequest {self.id}: {self.subject} by User {self.requester_id}>"


class HelpRequestVolunteer(db.Model):
    """One row per (help request, volunteer). Replaces the JSON list (CON-16)."""
    __tablename__ = "help_request_volunteers"

    id              = db.Column(db.Integer, primary_key=True)
    help_request_id = db.Column(
        db.Integer, db.ForeignKey("help_requests.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    user_id         = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    created_at      = db.Column(db.DateTime, default=datetime.datetime.utcnow, nullable=False)

    help_request = db.relationship("HelpRequest", back_populates="volunteer_rows")
    user         = db.relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        db.UniqueConstraint("help_request_id", "user_id", name="uq_help_request_volunteer"),
    )


class ConversationAnalytics(db.Model):
    """AI-powered analytics for conversations."""
    __tablename__ = 'conversation_analytics'

    id               = db.Column(db.Integer, primary_key=True)
    conversation_key = db.Column(db.String(100), unique=True, nullable=False)
    user1_id         = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    user2_id         = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)

    total_messages      = db.Column(db.Integer, default=0)
    messages_this_week  = db.Column(db.Integer, default=0)
    messages_last_week  = db.Column(db.Integer, default=0)
    subjects_discussed  = db.Column(db.JSON)
    top_subjects        = db.Column(db.JSON)

    first_message_at  = db.Column(db.DateTime)
    last_message_at   = db.Column(db.DateTime)
    most_active_day   = db.Column(db.String(20))
    most_active_hour  = db.Column(db.Integer)

    total_study_sessions  = db.Column(db.Integer, default=0)
    total_study_time_hours= db.Column(db.Float, default=0)
    engagement_score      = db.Column(db.Float, default=0)
    learning_score        = db.Column(db.Float, default=0)
    avg_response_time_minutes = db.Column(db.Float)

    last_computed_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    needs_recompute  = db.Column(db.Boolean, default=False)

    user1 = db.relationship('User', foreign_keys=[user1_id])
    user2 = db.relationship('User', foreign_keys=[user2_id])

    def __repr__(self):
        return f'<ConversationAnalytics {self.conversation_key}>'


class Assignment(db.Model):
    """Personal assignment tracking with optional sharing for help."""
    __tablename__ = "assignments"

    id        = db.Column(db.Integer, primary_key=True)
    user_id   = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    resources = db.Column(db.JSON, default=list)

    title       = db.Column(db.String(200), nullable=False)
    subject     = db.Column(db.String(100), index=True)
    description = db.Column(db.Text)

    due_date           = db.Column(db.DateTime, nullable=False, index=True)
    estimated_hours    = db.Column(db.Float)
    time_spent_minutes = db.Column(db.Integer, default=0)

    difficulty     = db.Column(db.String(20), default="medium")
    status         = db.Column(db.String(20), default="not_started", index=True)
    priority_score = db.Column(db.Float, default=0)

    is_shared_for_help = db.Column(db.Boolean, default=False, index=True)

    created_at   = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    completed_at = db.Column(db.DateTime)

    user = db.relationship("User", backref="assignments")

    # calculate_priority() removed — dead code, fully superseded by
    # services/homework_service.py::calculate_priority_score(), the sole
    # call site used across every route (get_my_assignments/
    # create_assignment/update_assignment/assignment_quick_actions/
    # get_homework_feed all call the service function and explicitly
    # assign the result back where persistence is intended). This wasn't
    # just unused — calling it again (an easy mistake, since it reads as
    # the obvious method to reach for on the model itself) would silently
    # reintroduce the bug the service extraction fixed: mutating and
    # persisting priority_score as a side effect of what looks like a read.

    def __repr__(self):
        return f"<Assignment {self.id}: {self.title} - {self.status}>"


class HomeworkSubmission(db.Model):
    """Represents one person helping another with an assignment."""
    __tablename__ = "homework_submissions"

    id            = db.Column(db.Integer, primary_key=True)
    assignment_id = db.Column(db.Integer, db.ForeignKey("assignments.id"), nullable=True, index=True)
    requester_id  = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    helper_id     = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    title       = db.Column(db.String(200), nullable=False)
    description = db.Column(db.Text)
    subject     = db.Column(db.String(100), index=True)
    difficulty  = db.Column(db.String(20))

    solution_text      = db.Column(db.Text)
    solution_resources = db.Column(MutableList.as_mutable(db.JSON), default=list)
    submitted_at       = db.Column(db.DateTime)

    feedback_text      = db.Column(db.Text)
    feedback_resources = db.Column(MutableList.as_mutable(db.JSON), default=list)
    feedback_at        = db.Column(db.DateTime)

    status               = db.Column(db.Enum(HomeworkSubmissionStatus, native_enum=False, values_callable=lambda e: [m.value for m in e]), default=HomeworkSubmissionStatus.PENDING.value, index=True)
    reaction_type        = db.Column(db.String(50))
    response_time_seconds= db.Column(db.Integer, nullable=True)
    reaction_at          = db.Column(db.DateTime, nullable=True)

    created_at        = db.Column(db.DateTime, default=datetime.datetime.utcnow, index=True)
    is_marked_helpful = db.Column(db.Boolean, default=False)

    # MIGRATION-001: missing columns
    feedback_rating = db.Column(db.Integer, nullable=True)

    requester  = db.relationship("User", foreign_keys=[requester_id])
    helper     = db.relationship("User", foreign_keys=[helper_id])
    assignment = db.relationship("Assignment", backref="help_submissions")

    def __repr__(self):
        return f"<HomeworkSubmission {self.id}: {self.title} - {self.status}>"


class User(UserMixin, db.Model):
    """Main user account - handles authentication and basic identity."""
    __tablename__ = "users"

    id                = db.Column(db.Integer, primary_key=True)
    in_study_session  = db.Column(db.Boolean(), default=False)
    username          = db.Column(db.String(50), unique=True, nullable=True, index=True)
    email             = db.Column(db.String(120), unique=True, nullable=False, index=True)
    pin               = db.Column(db.String(200), nullable=False)

    # google_id is Google's stable, unique per-account "sub" claim (NOT the
    # email — emails can be re-registered elsewhere/change). NULL google_id
    # = password-created account. This is the anchor that lets
    # google_callback() tell "an account already exists for this email,
    # created via Google, safe to log in" apart from "an account already
    # exists for this email, created via password, do NOT log in just
    # because Google authenticated the same address" — closing an OAuth
    # account-hijack gap.
    google_id = db.Column(db.String(255), unique=True, nullable=True, index=True)

    name = db.Column(db.String(100), nullable=False)
    bio  = db.Column(db.String(500))
    avatar = db.Column(db.String(200))

    role   = db.Column(db.String(20), default="student")
    status = db.Column(db.String(30), default="pending_verification")
    email_verified = db.Column(db.Boolean, default=False)

    reputation       = db.Column(db.Integer, default=0, index=True)
    reputation_level = db.Column(db.String(20), default="Newbie")

    last_active   = db.Column(db.DateTime)
    login_streak  = db.Column(db.Integer, default=0)
    total_posts   = db.Column(db.Integer, default=0)
    total_helpful = db.Column(db.Integer, default=0)

    # JSONB on Postgres (dialect-conditional), plain JSON on SQLite. GIN
    # index added below in __table_args__.
    skills         = db.Column(MutableList.as_mutable(JSONB_VARIANT), default=list)
    learning_goals = db.Column(MutableList.as_mutable(db.JSON), default=list)
    privacy_settings      = db.Column(MutableDict.as_mutable(db.JSON), default=dict)
    notification_settings = db.Column(MutableDict.as_mutable(db.JSON), default=dict)
    connection_settings   = db.Column(MutableDict.as_mutable(db.JSON), default=dict)

    help_streak_current      = db.Column(db.Integer, nullable=False, default=0)
    help_streak_longest      = db.Column(db.Integer, nullable=False, default=0)
    help_streak_last_updated = db.Column(db.DateTime, nullable=True)
    help_streak_frozen       = db.Column(db.Boolean, nullable=False, default=False)

    total_helps_given    = db.Column(db.Integer, nullable=False, default=0)
    total_helps_received = db.Column(db.Integer, nullable=False, default=0)
    first_responder_count= db.Column(db.Integer, nullable=False, default=0)

    weekly_helps_count      = db.Column(db.Integer, nullable=False, default=0)
    weekly_helps_last_reset = db.Column(db.Date, nullable=True)

    user_metadata = db.Column(
        'metadata',
        MutableDict.as_mutable(db.JSON),
        default=lambda: {
            "search_history": [],
            "recent_views": [],
            "feed_preferences": {
                "default_filter": "all",
                "posts_per_page": 20,
                "show_images_preview": True
            },
            "ai_usage": {
                "total_requests": 0,
                "last_request_at": None
            }
        }
    )
    bookmark_folders = db.Column(MutableList.as_mutable(db.JSON), default=list)

    joined_at  = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    # Relationships
    student_profile    = db.relationship('StudentProfile', backref='user', uselist=False, cascade="all, delete-orphan")
    waitlist_signup    = db.relationship('WaitlistSignup', backref='user', uselist=False, cascade="all, delete-orphan")
    ai_usage_quota     = db.relationship('AIUsageQuota', backref='user', uselist=False, cascade="all, delete-orphan")
    posts              = db.relationship("Post", backref="author", lazy="dynamic", cascade="all, delete-orphan")
    comments           = db.relationship("Comment", backref="author", lazy="dynamic", cascade="all, delete-orphan")
    onboarding_details = db.relationship('OnboardingDetails', backref='user', uselist=False, cascade="all, delete-orphan")
    threads_created    = db.relationship("Thread", foreign_keys="Thread.creator_id", backref="creator", lazy="dynamic")
    badges             = db.relationship("UserBadge", backref="user", lazy="dynamic", cascade="all, delete-orphan")
    bookmark_relations = db.relationship("Bookmark", backref="user", lazy="dynamic", cascade="all, delete-orphan")

    __table_args__ = (
        # GIN index on skills for containment queries (Postgres-specific —
        # see the identical note on Post.__table_args__).
        db.Index("idx_users_skills_gin", "skills", postgresql_using="gin"),
        # Reputation is floored at 0 by award_reputation(); the constraint
        # is the database-level backstop so no code path can persist a
        # negative balance.
        db.CheckConstraint("reputation >= 0", name="ck_users_reputation_non_negative"),
    )

    @property
    def is_active(self):
        return (
            self.email_verified and
            self.status == "approved" and
            self.username is not None and
            self.pin != "PENDING_VERIFICATION"
        )

    @property
    def is_authenticated(self):
        return True

    @property
    def is_anonymous(self):
        return False

    def get_id(self):
        return str(self.id)

    def update_reputation_level(self):
        """
        Calculate and update reputation level.

        Delegates to services.reputation_levels (the shared table also
        used by badges.py/leaderboard.py/reputation.py) rather than
        reimplementing the tier boundaries here — a previous local
        implementation used strict "<" comparisons where the shared table
        uses an inclusive min/max range, and they disagreed at exactly
        reputation == 1000.

        Imported locally (not at module level) to avoid a circular import —
        services/*.py imports models.py, so models.py can't import
        services.reputation_levels at module scope.
        """
        from services.reputation_levels import get_reputation_level_name
        self.reputation_level = get_reputation_level_name(self.reputation)

    def __repr__(self):
        return f"<User @{self.username or self.email}>"


class StudentProfile(db.Model):
    """Extended profile info specific to students."""
    __tablename__ = "student_profiles"

    id      = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False, unique=True)
    # Identity (name, username, password hash) lives on User only; this table
    # holds the student-specific fields below.
    department = db.Column(db.String(100), nullable=True)  # indexed via idx_student_profiles_dept_user
    class_name = db.Column(db.String(50),  nullable=True, index=True)

    __table_args__ = (
        db.Index("idx_student_profiles_dept_user", "department", "user_id"),
    )

    def __repr__(self):
        return f"<Student @{self.user.username if self.user else 'Unknown'} - {self.department}>"


def _clean_string_list(value, max_items=30, max_len=100):
    """Normalise a JSON column that must hold a short list of plain strings.

    The matching, discovery and suggestion code reads these lists for every
    user and calls string/set operations on each item, so one malformed
    entry (a dict, a number, a huge string) would break it for everyone
    matched against that user. This is the last line of defence for every
    writer (profile API, onboarding, scripts); the API validators return an
    error before it ever gets here. The limits (30 items of 100 characters)
    are the most the onboarding questionnaire allows, so legitimate data is
    never cut.
    """
    if not isinstance(value, list):
        return []
    cleaned, seen = [], set()
    for item in value:
        if not isinstance(item, str):
            continue
        text = " ".join(item.replace("<", "").replace(">", "").split())[:max_len]
        if not text or text.lower() in seen:
            continue
        seen.add(text.lower())
        cleaned.append(text)
        if len(cleaned) >= max_items:
            break
    return cleaned


class OnboardingDetails(db.Model):
    __tablename__ = "onboarding_details"

    id      = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)

    department   = db.Column(db.String(100))
    class_level  = db.Column(db.String(20))

    subjects          = db.Column(MutableList.as_mutable(db.JSON), default=list)
    learning_style    = db.Column(db.String(300))
    study_preferences = db.Column(MutableList.as_mutable(db.JSON), default=list)
    help_subjects     = db.Column(MutableList.as_mutable(db.JSON), default=list)
    strong_subjects   = db.Column(MutableList.as_mutable(db.JSON), default=list)
    study_schedule    = db.Column(MutableDict.as_mutable(db.JSON), default=dict)

    session_length = db.Column(db.String(100))
    last_updated   = db.Column(db.DateTime)

    @validates("subjects", "study_preferences", "help_subjects", "strong_subjects")
    def _validate_string_lists(self, key, value):
        return _clean_string_list(value)


class WaitlistSignup(db.Model):
    __tablename__ = "waitlist_signups"

    id               = db.Column(db.Integer, primary_key=True)
    email            = db.Column(db.String(120), unique=True, nullable=False)
    user_id          = db.Column(db.Integer, db.ForeignKey("users.id"), unique=True)
    referral_code    = db.Column(db.String(20), unique=True, nullable=False)
    referred_by      = db.Column(db.String(20))
    referral_count   = db.Column(db.Integer, default=0)
    waitlist_position= db.Column(db.Integer)
    signup_date      = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    status           = db.Column(db.String(20), default='waiting')


# ============================================================================
# CONTENT MODELS
# ============================================================================

class Post(db.Model):
    """Main content type - questions, discussions, resources."""
    __tablename__ = "posts"

    id          = db.Column(db.Integer, primary_key=True)
    student_id  = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    title        = db.Column(db.String(200), nullable=False)
    text_content = db.Column(db.Text)
    post_type    = db.Column(db.String(50), nullable=False, default="discussion", index=True)

    resources  = db.Column(MutableList.as_mutable(db.JSON))
    department = db.Column(db.String(100), index=True)
    # JSONB on Postgres (dialect-conditional — see JSONB_VARIANT at module
    # scope), plain JSON on SQLite. The GIN index below in __table_args__
    # is the actual performance payoff — tag containment queries go from
    # a sequential scan to an index scan on Postgres; it's a no-op on
    # SQLite.
    tags       = db.Column(MutableList.as_mutable(JSONB_VARIANT), default=list)

    positive_reactions_count = db.Column(db.Integer, default=0)
    views_count              = db.Column(db.Integer, default=0)
    comments_count           = db.Column(db.Integer, default=0)
    bookmark_count           = db.Column(db.Integer, default=0)

    thread_enabled = db.Column(db.Boolean, default=False)

    is_solved = db.Column(db.Boolean, default=False)
    is_pinned = db.Column(db.Boolean, default=False)
    is_locked = db.Column(db.Boolean, default=False)

    posted_at = db.Column(db.DateTime, default=datetime.datetime.utcnow, index=True)
    edited_at = db.Column(db.DateTime)
    solved_at = db.Column(db.DateTime)

    comments  = db.relationship("Comment",      backref="post", lazy="dynamic", cascade="all, delete-orphan")
    # A post's discussion thread belongs to its members, not to the post
    # author: deleting the post must NOT delete the thread (and every
    # member's messages). The FK is ON DELETE SET NULL; the ORM nulls
    # thread.post_id for loaded rows as well (no delete cascade here).
    threads   = db.relationship("Thread",        backref="post", lazy="dynamic", cascade="save-update, merge")
    reactions = db.relationship("PostReaction",  backref="post", lazy="dynamic", cascade="all, delete-orphan")
    bookmarks = db.relationship("Bookmark",      backref="post", lazy="dynamic", cascade="all, delete-orphan")
    # These were previously undeclared, so an ORM-level db.session.delete(post)
    # never cascaded to them and they were left as orphaned rows referencing
    # a deleted post_id. (routes/student/posts.py's delete_post() also
    # explicitly bulk-deletes these as a safety net for any bulk
    # `.query.filter(...).delete()` code path that bypasses the ORM cascade
    # below entirely.)
    views     = db.relationship("PostView",      backref="post", lazy="dynamic", cascade="all, delete-orphan")
    follows   = db.relationship("PostFollow",     backref="post", lazy="dynamic", cascade="all, delete-orphan")

    __table_args__ = (
        # GIN index on tags for containment queries. postgresql_using="gin"
        # makes this Postgres-specific by construction — GIN is not a
        # SQLite index type.
        db.Index("idx_posts_tags_gin", "tags", postgresql_using="gin"),
        # Keyset feed pagination (ORDER BY posted_at DESC, id DESC) and the
        # per-filter feeds (type / department / author).
        db.Index("idx_posts_posted_at_id", "posted_at", "id"),
        db.Index("idx_posts_type_posted_at", "post_type", "posted_at"),
        db.Index("idx_posts_dept_posted_at", "department", "posted_at"),
        db.Index("idx_posts_student_posted_at", "student_id", "posted_at"),
    )

    def __repr__(self):
        return f"<Post {self.id}: {self.title[:30]}>"


class PostView(db.Model):
    """Track post views by users."""
    __tablename__ = "post_views"

    id        = db.Column(db.Integer, primary_key=True)
    user_id   = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    post_id   = db.Column(db.Integer, db.ForeignKey("posts.id"), nullable=False)
    viewed_at = db.Column(db.DateTime, default=datetime.datetime.utcnow, index=True)

    # One row per (viewer, post): views_count means *unique viewers*. (The old
    # constraint included viewed_at, so it never actually de-duplicated.)
    __table_args__ = (
        # (post_id, viewed_at) serves "views of these posts since X" and, as
        # a leading-column prefix, every plain post_id lookup.
        db.Index("ix_post_views_post_id_viewed_at", "post_id", "viewed_at"),
        # One row per viewer per post ("unique viewers"). Enforced by the
        # database so concurrent view requests cannot create duplicates.
        db.UniqueConstraint('user_id', 'post_id', name='uq_post_views_user_post'),
    )


class Comment(db.Model):
    """Comments on posts - supports nested replies."""
    __tablename__ = "comments"

    id         = db.Column(db.Integer, primary_key=True)
    post_id    = db.Column(db.Integer, db.ForeignKey("posts.id"), nullable=False, index=True)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    # CASCADE — deleting a top-level comment should remove its replies.
    # Matches the existing ORM-level cascade="all, delete-orphan" on
    # Comment.replies below; ondelete="CASCADE" here enforces the same
    # behavior at the DB level too, as defense-in-depth for any bulk
    # delete that bypasses the ORM.
    parent_id  = db.Column(db.Integer, db.ForeignKey("comments.id", ondelete="CASCADE"), nullable=True)

    text_content = db.Column(db.Text, nullable=False)
    resources    = db.Column(MutableList.as_mutable(db.JSON))

    likes_count   = db.Column(db.Integer, default=0)
    helpful_count = db.Column(db.Integer, default=0)
    replies_count = db.Column(db.Integer, default=0)
    depth_level   = db.Column(db.Integer, default=0, index=True)

    is_solution = db.Column(db.Boolean, default=False)
    is_deleted  = db.Column(db.Boolean, default=False)

    posted_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    edited_at = db.Column(db.DateTime)

    replies = db.relationship(
        "Comment",
        backref=db.backref("parent", remote_side=[id]),
        cascade="all, delete-orphan",
        lazy="dynamic"
    )
    likes = db.relationship("CommentLike", backref="comment", lazy="dynamic", cascade="all, delete-orphan")

    @property
    def direct_replies(self):
        return Comment.query.filter_by(
            parent_id=self.id, is_deleted=False
        ).order_by(Comment.posted_at.asc()).all()

    def __repr__(self):
        return f"<Comment {self.id} on Post {self.post_id}>"


class CommentHelpfulMark(db.Model):
    """Track which users marked comments as helpful.

    `is_active` closes a reputation-farming gap: unmarking a comment as
    helpful used to delete this row entirely but never reversed the +3
    reputation award made when it was created — with no idempotency gate
    on the award itself, a marker could mark -> unmark -> mark -> unmark
    indefinitely and the comment author would receive +3 reputation on
    every single "mark" step, unbounded.

    Fix: this row is now soft-deleted (is_active=False) instead of
    hard-deleted on unmark, and PERMANENTLY RETAINED as the idempotency
    record for this exact (comment_id, user_id) pair. Re-marking after an
    unmark reactivates the existing row (is_active=True) instead of
    creating a new one — the pre-existing UniqueConstraint below already
    made a second insert for the same pair impossible, which is exactly
    what makes soft-delete-and-reactivate the natural fit here rather than
    insert-a-new-row-per-cycle. Reputation is awarded only on the row's
    FIRST creation, never on reactivation — see
    routes/student/posts/comments.py::mark_comment_helpful.
    """
    __tablename__ = "comment_helpful_marks"

    id         = db.Column(db.Integer, primary_key=True)
    comment_id = db.Column(db.Integer, db.ForeignKey("comments.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id    = db.Column(db.Integer, db.ForeignKey("users.id"),    nullable=False, index=True)
    marked_at  = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    is_active  = db.Column(db.Boolean, nullable=False, default=True, server_default=db.true())

    __table_args__ = (
        db.UniqueConstraint('comment_id', 'user_id', name='unique_helpful_mark'),
    )


# ============================================================================
# BOOKMARKS
# ============================================================================

class Bookmark(db.Model):
    """Save posts for later."""
    __tablename__ = "bookmarks"

    id         = db.Column(db.Integer, primary_key=True)
    post_id    = db.Column(db.Integer, db.ForeignKey("posts.id"), nullable=False, index=True)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    folder_id = db.Column(db.Integer, db.ForeignKey("bookmark_folders.id"), nullable=True, index=True)
    folder    = db.Column(db.String(100), default="Saved", index=True)

    notes          = db.Column(db.Text)
    tags           = db.Column(MutableList.as_mutable(db.JSON), default=list)
    bookmarked_at  = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    __table_args__ = (
        db.UniqueConstraint('post_id', 'student_id', name='unique_bookmark'),
        # List query: WHERE student_id=? ORDER BY bookmarked_at DESC, id DESC
        db.Index('idx_bookmarks_student_time', 'student_id', 'bookmarked_at', 'id'),
        # Per-folder list: WHERE student_id=? AND folder_id=? ORDER BY bookmarked_at DESC
        db.Index('idx_bookmarks_student_folder_time', 'student_id', 'folder_id', 'bookmarked_at', 'id'),
    )

    def __repr__(self):
        return f"<Bookmark: User {self.student_id} -> Post {self.post_id}>"


class BookmarkFolder(db.Model):
    """Organized bookmark folders with metadata."""
    __tablename__ = "bookmark_folders"

    id      = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    name        = db.Column(db.String(100), nullable=False)
    description = db.Column(db.String(300))
    icon        = db.Column(db.String(50), default="📁")
    color       = db.Column(db.String(20), default="#6B7280")

    position   = db.Column(db.Integer, default=0)
    is_default = db.Column(db.Boolean, default=False)

    bookmark_count = db.Column(db.Integer, default=0)

    created_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    updated_at = db.Column(db.DateTime, onupdate=datetime.datetime.utcnow)

    # No ORM cascade: bookmark_service.delete_folder() moves or deletes a folder's
    # bookmarks explicitly so Post.bookmark_count stays correct.
    bookmarks = db.relationship("Bookmark", backref="folder_obj", lazy="dynamic")

    __table_args__ = (
        db.UniqueConstraint('user_id', 'name', name='unique_folder_per_user'),
    )

    def __repr__(self):
        return f"<BookmarkFolder {self.id}: {self.name}>"


# ============================================================================
# THREADS
# ============================================================================

class Thread(db.Model):
    """Private collaboration groups."""
    __tablename__ = "threads"

    id         = db.Column(db.Integer, primary_key=True)
    post_id    = db.Column(db.Integer, db.ForeignKey("posts.id", ondelete="SET NULL"), nullable=True, index=True)
    creator_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    title       = db.Column(db.String(200), nullable=False)
    description = db.Column(db.Text)
    avatar      = db.Column(db.String(300), nullable=True)

    is_open           = db.Column(db.Boolean, default=True)
    max_members       = db.Column(db.Integer, default=10)
    requires_approval = db.Column(db.Boolean, default=True)

    department = db.Column(db.String(100), index=True)
    tags       = db.Column(MutableList.as_mutable(db.JSON), default=list)

    member_count  = db.Column(db.Integer, default=1)
    message_count = db.Column(db.Integer, default=0)

    created_at    = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    last_activity = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    members      = db.relationship("ThreadMember",      backref="thread", lazy="dynamic", cascade="all, delete-orphan")
    join_requests= db.relationship("ThreadJoinRequest", backref="thread", lazy="dynamic", cascade="all, delete-orphan")
    messages     = db.relationship("ThreadMessage",     backref="thread", lazy="dynamic", cascade="all, delete-orphan")
    meeting_notes= db.relationship("ThreadMeetingNote", backref="thread", lazy="dynamic", cascade="all, delete-orphan")

    __table_args__ = (
        # Supports listing open threads sorted by most recent activity
        db.Index("idx_threads_open_activity", "is_open", db.text("last_activity DESC")),
    )

    def __repr__(self):
        return f"<Thread {self.id}: {self.title}>"


class ThreadMember(db.Model):
    """Approved members of a thread."""
    __tablename__ = "thread_members"

    id        = db.Column(db.Integer, primary_key=True)
    thread_id = db.Column(db.Integer, db.ForeignKey("threads.id"), nullable=False, index=True)
    student_id= db.Column(db.Integer, db.ForeignKey("users.id"),   nullable=False, index=True)

    role = db.Column(db.String(20), default="member")

    joined_at     = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    last_read_at  = db.Column(db.DateTime)
    # Monotonic read pointer: id of the newest message this member has seen.
    # Unread = messages with a greater id from other users (TH-18).
    last_read_message_id = db.Column(db.Integer, nullable=True)
    messages_sent = db.Column(db.Integer, default=0)

    __table_args__ = (
        db.UniqueConstraint('thread_id', 'student_id', name='unique_thread_member'),
        # Supports unread-count queries: find messages after last_read_at for a member
        db.Index("idx_thread_member_last_read", "thread_id", "student_id", "last_read_at"),
    )

    def __repr__(self):
        return f"<ThreadMember: User {self.student_id} in Thread {self.thread_id}>"


class ThreadJoinRequest(db.Model):
    """Pending requests to join threads."""
    __tablename__ = "thread_join_requests"

    id           = db.Column(db.Integer, primary_key=True)
    thread_id    = db.Column(db.Integer, db.ForeignKey("threads.id"), nullable=False, index=True)
    requester_id = db.Column(db.Integer, db.ForeignKey("users.id"),   nullable=False, index=True)

    message     = db.Column(db.Text)
    status      = db.Column(db.Enum(ThreadJoinRequestStatus, native_enum=False, values_callable=lambda e: [m.value for m in e]), default=ThreadJoinRequestStatus.PENDING.value, index=True)
    reviewed_at = db.Column(db.DateTime)
    requested_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    reviewed_by = db.Column(db.Integer, db.ForeignKey("users.id"))

    __table_args__ = (
        db.UniqueConstraint('thread_id', 'requester_id', name='unique_join_request'),
    )

    def __repr__(self):
        return f"<JoinRequest: User {self.requester_id} -> Thread {self.thread_id} [{self.status}]>"


class ThreadMessage(db.Model):
    """Chat messages inside threads — includes replies, pins, and AI messages."""
    __tablename__ = "thread_messages"

    id        = db.Column(db.Integer, primary_key=True)
    thread_id = db.Column(db.Integer, db.ForeignKey("threads.id"), nullable=False, index=True)
    sender_id = db.Column(db.Integer, nullable=False, index=True)  # no db.ForeignKey — see history note

    text_content = db.Column(db.Text, nullable=False, default="")

    # Attachment (single file per message). Legacy `attachment` column
    # (String 255) is superseded by attachment_url (String 500) but kept
    # for migration safety.
    attachment      = db.Column(db.String(255), nullable=True)
    attachment_url  = db.Column(db.String(500), nullable=True)
    attachment_name = db.Column(db.String(255), nullable=True)
    attachment_type = db.Column(db.String(50),  nullable=True)   # "image" | "video" | "document"
    attachment_size = db.Column(db.Integer,      nullable=True)  # bytes

    # Reply thread
    reply_to_id = db.Column(
        db.Integer,
        db.ForeignKey("thread_messages.id", ondelete="SET NULL"),
        nullable=True,
        index=True
    )

    # Pin state
    is_pinned    = db.Column(db.Boolean, default=False, nullable=False)
    pinned_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)

    # Learnora / bot flag
    is_ai_response = db.Column(db.Boolean, default=False, nullable=False)
    # Which AI personality sent this (null for human messages or default Learnora)
    ai_personality = db.Column(db.String(50), nullable=True)

    # Edit / delete state
    is_edited  = db.Column(db.Boolean, default=False)
    is_deleted = db.Column(db.Boolean, default=False)

    # Values: 'sent' | 'delivered' | 'read'
    status = db.Column(db.Enum(MessageDeliveryStatus, native_enum=False, values_callable=lambda e: [m.value for m in e]), nullable=False, default=MessageDeliveryStatus.SENT.value)

    sent_at   = db.Column(db.DateTime, default=datetime.datetime.utcnow, index=True, nullable=False)
    edited_at = db.Column(db.DateTime, nullable=True)

    # Idempotency key supplied by the sending client (optimistic-UI temp id).
    # A retry of the same send carries the same value and must not create a
    # second row (TH-12). NULL for AI messages and legacy rows.
    client_msg_id = db.Column(db.String(64), nullable=True)

    reactions = db.relationship(
        "ThreadMessageReaction",
        backref="message",
        lazy="dynamic",
        cascade="all, delete-orphan"
    )
    reply_to = db.relationship(
        "ThreadMessage",
        remote_side=[id],
        foreign_keys=[reply_to_id],
        backref=db.backref("replies", lazy="dynamic")
    )

    __table_args__ = (
        # Composite index for fetching active messages in a thread ordered by time
        db.Index("idx_tm_thread_active_time", "thread_id", "is_deleted", "sent_at"),
        # Composite index for fetching pinned messages in a thread
        db.Index("idx_tm_thread_pinned", "thread_id", "is_pinned", "is_deleted"),
        # Partial index: only index non-read messages (avoids bloat from fully-read history)
        db.Index("idx_tm_status", "status", postgresql_where=db.text("status != 'read'")),
        # Composite partial index for per-thread unread-count queries;
        # speeds up the COUNT queries in get_my_threads, indexing only
        # non-deleted rows.
        db.Index("idx_tm_thread_unread", "thread_id", "sender_id", "is_deleted", "sent_at",
                 postgresql_where=db.text("is_deleted = FALSE")),
        # Partial index: only index messages with a non-null AI personality
        db.Index("idx_tm_ai_personality", "ai_personality",
                 postgresql_where=db.text("ai_personality IS NOT NULL")),
        # Idempotent sends (TH-12): one row per (thread, sender, client id).
        db.Index(
            "uq_thread_msg_client_id", "thread_id", "sender_id", "client_msg_id",
            unique=True,
            postgresql_where=db.text("client_msg_id IS NOT NULL"),
            sqlite_where=db.text("client_msg_id IS NOT NULL"),
        ),
    )

    def __repr__(self):
        return f"<ThreadMessage {self.id} in Thread {self.thread_id}>"


class ThreadMessageReaction(db.Model):
    """
    Emoji reactions on thread messages. One reaction per user per message
    (UniqueConstraint). Sending the same emoji again toggles it off
    (handled in the WS manager).
    """
    __tablename__ = "thread_message_reactions"

    id         = db.Column(db.Integer, primary_key=True)
    message_id = db.Column(
        db.Integer,
        db.ForeignKey("thread_messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )
    user_id    = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    emoji      = db.Column(db.String(10), nullable=False)
    reacted_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    user = db.relationship("User", backref="thread_reactions")

    __table_args__ = (
        db.UniqueConstraint("message_id", "user_id", name="unique_thread_msg_reaction"),
        db.Index("idx_thread_rxn_message", "message_id"),
    )

    def __repr__(self):
        return f"<ThreadMessageReaction {self.emoji} by User {self.user_id} on Msg {self.message_id}>"


class ThreadMessageAttachment(db.Model):
    """
    Multiple attachments per thread message. Replaces the legacy
    single-attachment columns on ThreadMessage, which remain nullable for
    backward compatibility and will be dropped in a later release once
    all reads go through this table.
    """
    __tablename__ = "thread_message_attachments"

    id              = db.Column(db.Integer, primary_key=True)
    message_id      = db.Column(
        db.Integer,
        db.ForeignKey("thread_messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True
    )
    attachment_url  = db.Column(db.String(500), nullable=False)
    attachment_name = db.Column(db.String(255), nullable=True)
    attachment_type = db.Column(db.String(50),  nullable=True)   # 'image' | 'video' | 'document'
    attachment_size = db.Column(db.Integer,      nullable=True)  # bytes
    sort_order      = db.Column(db.Integer,      nullable=False, default=0)
    created_at      = db.Column(db.DateTime,     nullable=False, default=datetime.datetime.utcnow)

    message = db.relationship(
        "ThreadMessage",
        backref=db.backref("attachments", lazy="dynamic", cascade="all, delete-orphan")
    )

    __table_args__ = (
        db.Index("idx_tma_message_id",   "message_id"),
        db.Index("idx_tma_message_sort", "message_id", "sort_order"),
    )

    def __repr__(self):
        return f"<ThreadMessageAttachment {self.id}: '{self.attachment_name}' on Msg {self.message_id}>"

    def to_dict(self):
        return {
            "id":              self.id,
            "message_id":      self.message_id,
            "attachment_url":  self.attachment_url,
            "attachment_name": self.attachment_name,
            "attachment_type": self.attachment_type,
            "attachment_size": self.attachment_size,
            "sort_order":      self.sort_order,
            "created_at":      self.created_at.isoformat() if self.created_at else None,
        }


class ThreadMeetingNote(db.Model):
    """AI-generated structured meeting notes for a thread conversation."""
    __tablename__ = "thread_meeting_notes"

    id            = db.Column(db.Integer, primary_key=True)
    thread_id     = db.Column(db.Integer, db.ForeignKey("threads.id", ondelete="CASCADE"), nullable=False, index=True)
    created_by    = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    message_range = db.Column(db.Integer, nullable=False)   # requested window (50 | 100 | 500)
    message_count = db.Column(db.Integer, nullable=False)   # actual messages analysed
    notes_json    = db.Column(db.JSON,    nullable=False)   # structured output from AI
    created_at    = db.Column(db.DateTime, nullable=False, default=datetime.datetime.utcnow)

    __table_args__ = (
        db.Index("idx_tmn_thread_id",      "thread_id"),
        db.Index("idx_tmn_created_at",     "created_at"),
        db.Index("idx_tmn_thread_created", "thread_id", "created_at"),
    )

    def __repr__(self):
        return f"<ThreadMeetingNote {self.id}: Thread {self.thread_id}>"


class Connection(db.Model):
    """Friend/connection system."""
    __tablename__ = "connections"

    id           = db.Column(db.Integer, primary_key=True)
    requester_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    receiver_id  = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    status       = db.Column(db.Enum(ConnectionStatus, native_enum=False, values_callable=lambda e: [m.value for m in e]), default=ConnectionStatus.PENDING.value, index=True)

    # DEPRECATED (audit CON-24): constant "connection", no longer read or
    # written by application code. Column kept for one release (two-step
    # rollout); drop in the follow-up migration.
    connection_type  = db.Column(db.String(30), default="connection")

    # Audit CON-19: the message the requester attached to the request.
    # Immutable once sent. requester_notes / receiver_notes are now strictly
    # PRIVATE notes and are never shown to the other party.
    request_message  = db.Column(db.Text)
    requester_notes  = db.Column(db.Text)
    receiver_notes   = db.Column(db.Text)

    requested_at = db.Column(db.DateTime, default=datetime.datetime.utcnow, nullable=False)
    # Time of the last status transition (accept / reject / block / re-request).
    responded_at = db.Column(db.DateTime, default=datetime.datetime.utcnow, nullable=False)

    # DEPRECATED (audit CON-07): single flag shared by both parties. Replaced
    # by requester_seen / receiver_seen below; no longer read or written.
    is_seen = db.Column(db.Boolean, default=False)

    # Audit CON-07: one "seen" flag per party.
    #   receiver_seen  -> receiver has seen the (pending) incoming request
    #   requester_seen -> requester has seen the response (accepted/rejected)
    receiver_seen  = db.Column(db.Boolean, default=False, nullable=False, server_default=db.false())
    requester_seen = db.Column(db.Boolean, default=False, nullable=False, server_default=db.false())

    # Explicit "who blocked whom" column. block_user() previously swapped
    # requester_id/receiver_id on an existing row so that "receiver_id"
    # would always mean "the blocker" — that corrupted the original
    # connection-request history and disagreed with other independently
    # written "is this blocked" checks elsewhere. blocked_by_id is the
    # single, unambiguous source of truth for that question;
    # requester_id/receiver_id are never mutated to express blocking
    # anymore. NULL unless status == "blocked".
    blocked_by_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True, index=True)

    __table_args__ = (
        db.UniqueConstraint('requester_id', 'receiver_id', name='unique_connection'),
        db.CheckConstraint('requester_id != receiver_id', name='no_self_connection'),
    )

    def __repr__(self):
        return f"<Connection: {self.requester_id} -> {self.receiver_id} [{self.status}]>"


# ----------------------------------------------------------------------------
# Functional (expression) index on the normalized/unordered connection pair
# plus status, serving every or_(and_(...), and_(...)) bidirectional
# connection lookup across connections.py/messages.py/search.py.
#
# NOTE — this is a *lookup-speed* index only, and is deliberately NOT
# unique. The uniqueness guarantee on just the pair (no status) is a
# separate index, immediately below.
#
# LEAST/GREATEST are Postgres functions with no SQLite equivalent. Unlike
# postgresql_using=... on a plain db.Index() (which only changes the
# index *type* on Postgres but still emits the same DDL, including the
# LEAST/GREATEST expressions, on every dialect — tested and confirmed to
# break `db.create_all()` on SQLite), a raw DDL() gated with
# .execute_if(dialect="postgresql") is skipped entirely on non-Postgres
# dialects, which is what actually makes this Postgres-only.
# ----------------------------------------------------------------------------
from sqlalchemy import event, DDL  # noqa: E402

_connections_pair_status_index = DDL(
    "CREATE INDEX IF NOT EXISTS idx_connections_pair_status "
    "ON connections (LEAST(requester_id, receiver_id), GREATEST(requester_id, receiver_id), status)"
)
event.listen(
    Connection.__table__,
    "after_create",
    _connections_pair_status_index.execute_if(dialect="postgresql"),
)

# ----------------------------------------------------------------------------
# UNIQUE functional index on JUST the normalized/unordered pair — no status
# column — so a reverse-direction duplicate Connection row (A,B) + (B,A)
# becomes impossible to insert at the database level, closing the race
# where two users sending each other a connection request at close to the
# same instant could both pass send_connection_request's plain
# SELECT-based "no existing connection" check and both INSERT.
#
# Same DDL + execute_if(dialect="postgresql") pattern as
# idx_connections_pair_status above, for the identical reason.
#
# send_connection_request (routes/student/connections/crud.py) catches
# the resulting IntegrityError and responds with the same "already
# connected/pending" message its existing-row check already produces —
# see that function for the paired application-level handling.
# ----------------------------------------------------------------------------
_connections_pair_unique = DDL(
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_connections_pair "
    "ON connections (LEAST(requester_id, receiver_id), GREATEST(requester_id, receiver_id))"
)
event.listen(
    Connection.__table__,
    "after_create",
    _connections_pair_unique.execute_if(dialect="postgresql"),
)


class Mention(db.Model):
    """Track @username mentions."""
    __tablename__ = "mentions"

    id                   = db.Column(db.Integer, primary_key=True)
    mentioned_in_type    = db.Column(db.String(20), nullable=False, index=True)
    mentioned_in_id      = db.Column(db.Integer,    nullable=False, index=True)
    mentioned_user_id    = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    mentioned_by_user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    is_read              = db.Column(db.Boolean, default=False)
    mentioned_at         = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    def __repr__(self):
        return f"<Mention: @User{self.mentioned_user_id} in {self.mentioned_in_type} {self.mentioned_in_id}>"


class PostFollow(db.Model):
    """Follow posts for notifications."""
    __tablename__ = "post_follows"

    id         = db.Column(db.Integer, primary_key=True)
    post_id    = db.Column(db.Integer, db.ForeignKey("posts.id"), nullable=False, index=True)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    followed_at        = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    notify_on_comment  = db.Column(db.Boolean, default=True)
    notify_on_solution = db.Column(db.Boolean, default=True)

    __table_args__ = (
        db.UniqueConstraint('post_id', 'student_id', name='unique_post_follow'),
    )

    def __repr__(self):
        return f"<Follow: User {self.student_id} -> Post {self.post_id}>"


class Message(db.Model):
    """Private messaging between connected users."""
    __tablename__ = "messages"

    id          = db.Column(db.Integer, primary_key=True)
    # Deliberately left as RESTRICT (the default when no ondelete= is
    # given) rather than CASCADE — cascading a user deletion into these
    # would silently delete the *other* user's message history too. If
    # account deletion is ever built as a feature, the right model is a
    # soft-delete/anonymization flow on User, not a hard DELETE.
    sender_id   = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    resources   = db.Column(MutableList.as_mutable(db.JSON), default=list)
    receiver_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)

    body           = db.Column(db.Text, nullable=False)
    status         = db.Column(db.Enum(MessageDeliveryStatus, native_enum=False, values_callable=lambda e: [m.value for m in e]), default=MessageDeliveryStatus.SENT.value)
    client_temp_id = db.Column(db.String(300))

    sent_at    = db.Column(db.DateTime, default=datetime.datetime.utcnow, index=True)
    is_read    = db.Column(db.Boolean, default=False, index=True)
    read_at    = db.Column(db.DateTime)
    is_deleted = db.Column(db.Boolean, default=False, index=True)

    deleted_by_sender   = db.Column(db.Boolean, default=False)
    deleted_by_receiver = db.Column(db.Boolean, default=False)

    __table_args__ = (
        # Conversation history / keyset pagination: both OR-branches of
        # "(sender=a AND receiver=b) OR (sender=b AND receiver=a)" ordered by id.
        db.Index("ix_messages_pair_id", "sender_id", "receiver_id", "id"),
        # Unread counts and per-partner unread: only unread rows are indexed.
        db.Index(
            "ix_messages_receiver_unread", "receiver_id", "sender_id",
            postgresql_where=db.text("is_read = false"),
            sqlite_where=db.text("is_read = 0"),
        ),
        # sync_state after a reconnect: incoming messages after a cursor.
        db.Index("ix_messages_receiver_sent", "receiver_id", "sent_at", "id"),
        # Idempotent sends: a client retry (lost ack, reconnect, restart)
        # carries the same client_temp_id and must not create a second row.
        db.Index(
            "uq_messages_sender_client_temp",
            "sender_id", "client_temp_id",
            unique=True,
            postgresql_where=db.text("client_temp_id IS NOT NULL"),
            sqlite_where=db.text("client_temp_id IS NOT NULL"),
        ),
    )

    def __repr__(self):
        return f"<Message {self.id}: {self.sender_id} -> {self.receiver_id}>"


class MessageReaction(db.Model):
    """Emoji reactions to direct messages."""
    __tablename__ = 'message_reactions'

    id            = db.Column(db.Integer, primary_key=True)
    message_id    = db.Column(db.Integer, db.ForeignKey('messages.id'), nullable=False)
    user_id       = db.Column(db.Integer, db.ForeignKey('users.id'),    nullable=False)
    reaction_type = db.Column(db.String(50), nullable=False)
    emoji         = db.Column(db.String(10), nullable=False)
    reacted_at    = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    message = db.relationship('Message', backref='reactions')
    user    = db.relationship('User',    backref='message_reactions')

    __table_args__ = (
        db.UniqueConstraint('message_id', 'user_id', name='unique_user_reaction'),
    )

    def __repr__(self):
        return f'<MessageReaction {self.emoji} on message {self.message_id}>'


# ============================================================================
# STUDY SESSIONS & PEER TEACHING
# ============================================================================

class PeerTeachingRelationship(db.Model):
    """Formal mentor/mentee or peer teaching partnerships."""
    __tablename__ = 'peer_teaching_relationships'

    id          = db.Column(db.Integer, primary_key=True)
    teacher_id  = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)
    learner_id  = db.Column(db.Integer, db.ForeignKey('users.id'), nullable=False)

    subject      = db.Column(db.String(100), nullable=False)
    teaching_type= db.Column(db.String(50), default='peer')

    sessions_completed = db.Column(db.Integer, default=0)
    total_hours        = db.Column(db.Float, default=0.0)
    topics_covered     = db.Column(MutableList.as_mutable(db.JSON), default=list)

    initial_skill_level = db.Column(db.Integer)
    current_skill_level = db.Column(db.Integer)
    skill_improvement   = db.Column(db.Float, default=0.0)

    learner_rating   = db.Column(db.Float)
    teacher_rating   = db.Column(db.Float)
    learner_feedback = db.Column(db.Text)
    teacher_feedback = db.Column(db.Text)

    resources_shared           = db.Column(MutableList.as_mutable(db.JSON), default=list)
    problems_solved_together   = db.Column(db.Integer, default=0)

    status    = db.Column(db.String(20), default='active')
    is_active = db.Column(db.Boolean, default=True)

    learning_goals  = db.Column(MutableList.as_mutable(db.JSON), default=list)
    goals_achieved  = db.Column(MutableList.as_mutable(db.JSON), default=list)
    achievements    = db.Column(MutableList.as_mutable(db.JSON), default=list)

    started_at      = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    completed_at    = db.Column(db.DateTime)
    last_session_at = db.Column(db.DateTime)
    created_at      = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    updated_at      = db.Column(db.DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    __table_args__ = (
        db.CheckConstraint('teacher_id != learner_id', name='check_different_users'),
        db.CheckConstraint('learner_rating >= 1 AND learner_rating <= 5', name='check_learner_rating'),
        db.CheckConstraint('teacher_rating >= 1 AND teacher_rating <= 5', name='check_teacher_rating'),
    )


# ============================================================================
# ENGAGEMENT & REACTIONS
# ============================================================================

class CommentLike(db.Model):
    """Like tracking for comments."""
    __tablename__ = "comment_likes"

    id         = db.Column(db.Integer, primary_key=True)
    comment_id = db.Column(db.Integer, db.ForeignKey("comments.id", ondelete="CASCADE"), nullable=False, index=True)
    student_id = db.Column(db.Integer, db.ForeignKey("users.id"),    nullable=False, index=True)
    liked_at   = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    __table_args__ = (
        db.UniqueConstraint('comment_id', 'student_id', name='unique_comment_like'),
        # Serves batch "did I like any of these comments" reverse lookups
        # (WHERE student_id = X AND comment_id IN (...)).
        db.Index("idx_comment_likes_student_comment", "student_id", "comment_id"),
    )

    def __repr__(self):
        return f"<CommentLike: User {self.student_id} -> Comment {self.comment_id}>"


class PostReaction(db.Model):
    """Emoji reactions for posts."""
    __tablename__ = "post_reactions"

    id            = db.Column(db.Integer, primary_key=True)
    post_id       = db.Column(db.Integer, db.ForeignKey("posts.id"), nullable=False, index=True)
    student_id    = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    reaction_type = db.Column(db.String(20), nullable=False)
    reacted_at    = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    __table_args__ = (
        db.UniqueConstraint('post_id', 'student_id', name='unique_post_reaction'),
        # Serves batch "did I react to any of these posts" reverse lookups
        # (WHERE student_id = X AND post_id IN (...)).
        db.Index("idx_post_reactions_student_post", "student_id", "post_id"),
    )

    def __repr__(self):
        return f"<Reaction: {self.reaction_type} on Post {self.post_id}>"


# ============================================================================
# GAMIFICATION
# ============================================================================

class Badge(db.Model):
    """Achievable badges."""
    __tablename__ = "badges"

    id           = db.Column(db.Integer, primary_key=True)
    name         = db.Column(db.String(100), unique=True, nullable=False)
    description  = db.Column(db.Text)
    icon         = db.Column(db.String(100))
    category     = db.Column(db.String(50), index=True)
    criteria     = db.Column(MutableDict.as_mutable(db.JSON))
    rarity       = db.Column(db.String(20), default="common")
    awarded_count= db.Column(db.Integer, default=0)
    is_active    = db.Column(db.Boolean, default=True)
    created_at   = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    def __repr__(self):
        return f"<Badge: {self.name} [{self.rarity}]>"


class UserBadge(db.Model):
    """Badges earned by users."""
    __tablename__ = "user_badges"

    id          = db.Column(db.Integer, primary_key=True)
    user_id     = db.Column(db.Integer, db.ForeignKey("users.id"),  nullable=False, index=True)
    badge_id    = db.Column(db.Integer, db.ForeignKey("badges.id"), nullable=False, index=True)
    earned_at   = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    is_featured = db.Column(db.Boolean, default=False)

    __table_args__ = (
        db.UniqueConstraint('user_id', 'badge_id', name='unique_user_badge'),
    )

    badge = db.relationship("Badge", backref="user_badges")

    def __repr__(self):
        return f"<UserBadge: User {self.user_id} earned Badge {self.badge_id}>"


class ReputationHistory(db.Model):
    """Log of all reputation changes."""
    __tablename__ = "reputation_history"

    id             = db.Column(db.Integer, primary_key=True)
    # CASCADE — meaningless without the user.
    user_id        = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    action         = db.Column(db.String(100), nullable=False)
    points_change  = db.Column(db.Integer, nullable=False)
    related_type   = db.Column(db.String(20))
    related_id     = db.Column(db.Integer)
    created_at     = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    reputation_before = db.Column(db.Integer)
    reputation_after  = db.Column(db.Integer)
    # Set by one-time awards (milestones, solutions, helpful marks) so the
    # same event can never pay out twice. NULL for ordinary rows; the unique
    # index below ignores NULLs on both PostgreSQL and SQLite.
    idempotency_key   = db.Column(db.String(120), nullable=True)

    __table_args__ = (
        # Period leaderboards scan "created_at >= window start" and aggregate
        # points_change per user_id. This covering index answers that from the
        # index alone (PostgreSQL: INCLUDE; elsewhere a plain created_at index)
        # and replaces three indexes (created_at, created_at+user_id, and the
        # automatic single-column ones), roughly halving that query's time.
        db.Index("ix_rep_history_created_cover", "created_at",
                 postgresql_include=["user_id", "points_change"]),
        # Per-user history (breakdown, own score): user_id is its leading column,
        # so a separate single-column user_id index is redundant.
        db.Index("idx_rep_history_user_date", "user_id", "created_at"),
        db.Index("uq_rep_history_idempotency_key", "idempotency_key", unique=True),
    )

    def __repr__(self):
        return f"<RepHistory: User {self.user_id} {self.points_change:+d} pts for {self.action}>"


# ============================================================================
# AI FEATURES
# ============================================================================

class AIConversation(db.Model):
    """AI chat conversations."""
    __tablename__ = "ai_conversations"

    id      = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)

    title    = db.Column(db.String(200), default="New Conversation")
    messages = db.Column(MutableList.as_mutable(db.JSON), default=list)

    attachment         = db.Column(db.String(200))
    related_post_id    = db.Column(db.Integer, db.ForeignKey("posts.id", ondelete="SET NULL"))
    related_comment_id = db.Column(db.Integer, db.ForeignKey("comments.id", ondelete="SET NULL"))

    last_incomplete_message   = db.Column(db.Text, nullable=True)
    is_last_message_complete  = db.Column(db.Boolean, default=True)
    error_count               = db.Column(db.Integer, default=0)

    total_messages = db.Column(db.Integer, default=0)
    tokens_used    = db.Column(db.Integer, default=0)
    is_archived    = db.Column(db.Boolean, default=False)
    # When the user deleted (archived) it: the retention purge's clock (LRN-11).
    archived_at    = db.Column(db.DateTime, nullable=True)

    created_at      = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    last_message_at = db.Column(db.DateTime)

    # Composite index covering get_conversations()'s hottest query pattern
    # — filter by (user_id, is_archived), sort by last_message_at — on
    # every sidebar load. Also serves plain user_id-only lookups via the
    # leftmost-prefix rule, so a separate single-column index isn't needed.
    #
    # idx_ai_conv_archived_last_msg (audit fix): services/jobs/
    # maintenance_jobs.py::alert_stale_ai_conversations_job() filters on
    # (is_archived, last_message_at) with NO user_id predicate — a
    # platform-wide weekly aggregate, not a per-user lookup. The index
    # above is led by user_id, so it cannot serve this query via the
    # leftmost-prefix rule; that job's own docstring and
    # BACKGROUND_JOBS.md §3.3 already (incorrectly) claimed this exact
    # index name existed for that purpose, which is what surfaced the
    # gap — the index was referenced everywhere it was needed except
    # here, where it actually needed to be declared.
    __table_args__ = (
        db.Index("idx_ai_conv_user_archived_lastmsg", "user_id", "is_archived", "last_message_at"),
        db.Index("idx_ai_conv_archived_last_msg", "is_archived", "last_message_at"),
    )


class AIUsageQuota(db.Model):
    """Track AI usage limits."""
    __tablename__ = "ai_usage_quotas"

    id                   = db.Column(db.Integer, primary_key=True)
    user_id              = db.Column(db.Integer, db.ForeignKey("users.id"), unique=True)
    daily_messages_limit = db.Column(db.Integer, default=50)
    daily_messages_used  = db.Column(db.Integer, default=0)
    last_reset_date      = db.Column(db.Date, default=datetime.date.today)
    last_message_time    = db.Column(db.DateTime, default=datetime.datetime.utcnow)


# ============================================================================
# ANALYTICS & TRACKING
# ============================================================================

class UserActivity(db.Model):
    """Track daily user activity for heatmap and streaks."""
    __tablename__ = "user_activity"

    id            = db.Column(db.Integer, primary_key=True)
    # CASCADE — meaningless without the user.
    # No separate user_id index: unique_daily_activity (user_id, activity_date)
    # already serves every user_id lookup as its leading column.
    user_id       = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    activity_date = db.Column(db.Date, default=utc_today, nullable=False, index=True)

    posts_created   = db.Column(db.Integer, default=0)
    comments_created= db.Column(db.Integer, default=0)
    threads_joined  = db.Column(db.Integer, default=0)
    messages_sent   = db.Column(db.Integer, default=0)
    helpful_count   = db.Column(db.Integer, default=0)
    activity_score  = db.Column(db.Integer, default=0)

    __table_args__ = (
        db.UniqueConstraint('user_id', 'activity_date', name='unique_daily_activity'),
    )

    def __repr__(self):
        return f"<Activity: User {self.user_id} on {self.activity_date}>"


class SearchIndex(db.Model):
    """
    Full-text search index for faster queries.

    Currently NEVER populated or queried anywhere in the codebase — every
    search in routes/student/search.py uses unindexed `ILIKE '%term%'`
    against the live tables instead. Left in place (not dropped), since
    removing it is a destructive schema change that needs a real
    migration and a product decision on whether full-text search is
    still planned.
    """
    __tablename__ = "search_index"

    id              = db.Column(db.Integer, primary_key=True)
    post_id         = db.Column(db.Integer, db.ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    searchable_text = db.Column(db.Text)
    department      = db.Column(db.String(100), index=True)
    post_type       = db.Column(db.String(50),  index=True)
    tags_text       = db.Column(db.String(500), index=True)
    indexed_at      = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    updated_at      = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    def __repr__(self):
        return f"<SearchIndex: Post {self.post_id}>"


# ============================================================================
# UTILITY & MODERATION
# ============================================================================

class Notification(db.Model):
    """In-app notifications."""
    __tablename__ = "notifications"

    id                = db.Column(db.Integer, primary_key=True)
    # CASCADE — a notification is meaningless without its user; if a user
    # account is ever hard-deleted, their notifications should go with it.
    user_id           = db.Column(db.Integer, db.ForeignKey('users.id', ondelete="CASCADE"), nullable=False, index=True)
    title             = db.Column(db.String(200), nullable=False)
    body              = db.Column(db.Text, nullable=False)
    link              = db.Column(db.String(200))
    # Every producer sets a type (services/notification_types.py is the registry).
    notification_type = db.Column(db.String(50), nullable=False, index=True)
    related_type      = db.Column(db.String(20))
    related_id        = db.Column(db.Integer)
    # The user whose action caused this notification (None for system ones).
    # Lets notify() skip blocked users and collapse repeats such as like/unlike
    # toggling. SET NULL: the notification outlives the actor's account.
    actor_id          = db.Column(db.Integer, db.ForeignKey('users.id', ondelete="SET NULL"), nullable=True)
    is_read           = db.Column(db.Boolean, default=False, index=True)
    created_at        = db.Column(db.DateTime, default=datetime.datetime.utcnow, index=True)
    read_at           = db.Column(db.DateTime)

    __table_args__ = (
        # Serves "newest notifications for a user" and "COUNT unread for a user":
        # both filter on user_id [and is_read] and sort/range on created_at.
        db.Index("ix_notifications_user_read_created", "user_id", "is_read", "created_at"),
    )

    def __repr__(self):
        return f"<Notification {self.id}: {self.notification_type} for User {self.user_id}>"


class PostReport(db.Model):
    """
    Content moderation.

    Retention: a report outlives the content it is about. Deleting the post
    (the author deleting it, or a moderator removing it) sets post_id to
    NULL instead of being blocked by the foreign key or taking the report
    with it; content_snapshot, captured when the report is filed, keeps the
    queue and the decision record readable afterwards. The same applies to
    the reporter and reviewer accounts.
    """
    __tablename__ = "post_reports"

    id          = db.Column(db.Integer, primary_key=True)
    post_id     = db.Column(db.Integer, db.ForeignKey("posts.id", ondelete="SET NULL"), nullable=True, index=True)
    reported_by = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    reason       = db.Column(db.String(100), nullable=False)
    description  = db.Column(db.Text)
    status       = db.Column(db.String(20), default="pending", index=True)
    reviewed_by  = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"))
    review_notes = db.Column(db.Text)
    action_taken = db.Column(db.String(100))

    # {"title", "excerpt", "author_id"} taken when the report is filed.
    content_snapshot = db.Column(db.JSON)

    reported_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    reviewed_at = db.Column(db.DateTime)

    __table_args__ = (
        # The moderation queue filters on status and sorts by reported_at.
        db.Index("ix_post_reports_status_reported_at", "status", "reported_at"),
        # One pending report per reporter per post, enforced by the database
        # (the route's check-then-insert alone lets a double submit through).
        db.Index(
            "uq_post_reports_pending_per_reporter", "post_id", "reported_by",
            unique=True,
            postgresql_where=sa_text("status = 'pending'"),
            sqlite_where=sa_text("status = 'pending'"),
        ),
    )

    def __repr__(self):
        return f"<Report {self.id}: Post {self.post_id} - {self.reason} [{self.status}]>"


class UserWarning(db.Model):
    """Track warnings for policy violations."""
    __tablename__ = "user_warnings"

    id      = db.Column(db.Integer, primary_key=True)
    # Warnings about a deleted account have no subject left, so they go with it.
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    reason      = db.Column(db.String(200), nullable=False)
    description = db.Column(db.Text)
    severity    = db.Column(db.String(20), default="low")
    issued_by   = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"))

    related_type = db.Column(db.String(20))
    related_id   = db.Column(db.Integer)

    is_active  = db.Column(db.Boolean, default=True)
    expires_at = db.Column(db.DateTime)
    issued_at  = db.Column(db.DateTime, default=datetime.datetime.utcnow)

    def __repr__(self):
        return f"<Warning: User {self.user_id} - {self.severity} [{self.reason}]>"


class ThreadUpload(db.Model):
    """A file uploaded through /threads/<id>/messages/upload.

    Tracked server-side so that (a) a thread message can only attach files its
    sender actually uploaded to THAT thread - the stored attachment fields come
    from this row, never from the client (TH-19), and (b) uploads that were
    never attached to a message (and files of deleted messages/threads) can be
    removed from storage.
    """
    __tablename__ = "thread_uploads"

    id            = db.Column(db.Integer, primary_key=True)
    user_id       = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    thread_id     = db.Column(db.Integer, db.ForeignKey("threads.id", ondelete="CASCADE"), nullable=False, index=True)
    public_id     = db.Column(db.String(255), nullable=False, unique=True)
    resource_type = db.Column(db.String(20), nullable=False)    # cloudinary kind: image|video|raw
    url           = db.Column(db.String(2048), nullable=False)
    filename      = db.Column(db.String(255))
    category      = db.Column(db.String(20))                    # image|video|document (attachment_type)
    size          = db.Column(db.Integer)
    created_at    = db.Column(db.DateTime, default=datetime.datetime.utcnow, nullable=False, index=True)
    attached_at   = db.Column(db.DateTime, index=True)          # NULL until used by a message

    def __repr__(self):
        return f"<ThreadUpload {self.id} user={self.user_id} thread={self.thread_id}>"


class MessageUpload(db.Model):
    """A file uploaded through /messages/resources/upload.

    Tracked server-side so that (a) a message can only attach files its
    sender actually uploaded - the attachment's URL/type/filename are taken
    from this row, never from the client - and (b) uploads that were never
    attached to a message can be removed from storage by a scheduled sweep.
    """
    __tablename__ = "message_uploads"

    id            = db.Column(db.Integer, primary_key=True)
    user_id       = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    resource_id   = db.Column(db.String(64), nullable=False, unique=True)
    public_id     = db.Column(db.String(255), nullable=False, unique=True)
    resource_type = db.Column(db.String(20), nullable=False)   # image|video|audio|document|file
    url           = db.Column(db.String(2048), nullable=False)
    filename      = db.Column(db.String(255))
    size          = db.Column(db.Integer)
    created_at    = db.Column(db.DateTime, default=datetime.datetime.utcnow, nullable=False, index=True)
    attached_at   = db.Column(db.DateTime, index=True)         # NULL until used by a message

    def __repr__(self):
        return f"<MessageUpload {self.id} user={self.user_id} attached={self.attached_at is not None}>"


class MessageReport(db.Model):
    """
    Content moderation for direct messages.

    Batch 5: routes/student/messages.py's report_message() route has
    existed for a while, taking a reason and description from the
    reporter — but its own code comment says "Create report (using
    existing PostReport model structure)... For now, we'll log it",
    and that's genuinely all it ever did: write a line to the
    application log and nothing else. No report of a message has ever
    been queryable or reviewable. This model (and the matching fix to
    that route) gives message reports the same persisted, reviewable
    shape PostReport already gives post reports, so a moderation queue
    can show both without silently missing half its real input.

    Mirrors PostReport's shape field-for-field rather than introducing a
    different convention, since the two will likely be reviewed through
    the same queue.
    """
    __tablename__ = "message_reports"

    id          = db.Column(db.Integer, primary_key=True)
    message_id  = db.Column(db.Integer, db.ForeignKey("messages.id", ondelete="SET NULL"), nullable=True, index=True)
    reported_by = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    reason       = db.Column(db.String(100), nullable=False)
    description  = db.Column(db.Text)
    status       = db.Column(db.String(20), default="pending", index=True)
    reviewed_by  = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"))
    review_notes = db.Column(db.Text)
    action_taken = db.Column(db.String(100))

    # {"body", "sender_id"} taken when the report is filed (see PostReport).
    content_snapshot = db.Column(db.JSON)

    reported_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    reviewed_at = db.Column(db.DateTime)

    __table_args__ = (
        db.Index("ix_message_reports_status_reported_at", "status", "reported_at"),
        db.Index(
            "uq_message_reports_pending_per_reporter", "message_id", "reported_by",
            unique=True,
            postgresql_where=sa_text("status = 'pending'"),
            sqlite_where=sa_text("status = 'pending'"),
        ),
    )

    def __repr__(self):
        return f"<MessageReport {self.id}: Message {self.message_id} - {self.reason} [{self.status}]>"



class PushToken(db.Model):
    """
    One browser/device registered for push notifications.

    A person can be signed in on several devices, and each has its own Firebase token, so tokens
    live in their own table instead of a single column on users (which meant enabling push on a
    second device silently moved pushes away from the first, and turning it off anywhere turned it
    off everywhere). A token belongs to exactly one account: registering it on a device detaches it
    from whoever held it before (shared computer, switching accounts).
    """
    __tablename__ = "push_tokens"

    id           = db.Column(db.Integer, primary_key=True)
    user_id      = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token        = db.Column(db.String(500), nullable=False, unique=True)
    device_label = db.Column(db.String(100), nullable=True)
    created_at   = db.Column(db.DateTime, default=datetime.datetime.utcnow, nullable=False)
    last_used_at = db.Column(db.DateTime, default=datetime.datetime.utcnow, nullable=False)


class PasswordResetToken(db.Model):
    """Secure password reset tokens."""
    __tablename__ = "password_reset_tokens"

    id         = db.Column(db.Integer, primary_key=True)
    user_id    = db.Column(db.Integer, db.ForeignKey('users.id', ondelete="CASCADE"), nullable=False, index=True)
    # SHA-256 hex digest of the emailed token. The raw token is never stored
    # (a database leak must not yield usable reset links).
    token_hash = db.Column(db.String(64), unique=True, nullable=False, index=True)
    created_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    expires_at = db.Column(db.DateTime, nullable=False, index=True)
    used       = db.Column(db.Boolean, default=False, nullable=False)
    used_at    = db.Column(db.DateTime)

    def is_valid(self):
        return not self.used and datetime.datetime.utcnow() < self.expires_at

    def __repr__(self):
        return f"<PasswordResetToken for User {self.user_id}>"


class EmailVerificationToken(db.Model):
    """
    Opaque, single-use, DB-backed email verification token — the same
    pattern as PasswordResetToken, replacing a previously stateless JWT.

    The old JWT stayed valid (decodable and accepted by the route) for
    its full 5-hour `exp` window regardless of how many times it had
    already been used, and a *first* successful verification
    auto-logged the caller in — so a leaked/forwarded verification link
    was a live session-hijack vector for up to 5 hours. Mirroring
    PasswordResetToken's mark-used-on-first-use design closes that gap
    the same way it was already closed for password resets.

    The JWT-based verification helpers that used to coexist with this model
    have been removed. Like PasswordResetToken, only the SHA-256 hash of the
    token is stored.
    """
    __tablename__ = "email_verification_tokens"

    id         = db.Column(db.Integer, primary_key=True)
    user_id    = db.Column(db.Integer, db.ForeignKey('users.id', ondelete="CASCADE"), nullable=False, index=True)
    # SHA-256 hex digest of the emailed token. The raw token is never stored
    # (a database leak must not yield usable verification links).
    token_hash = db.Column(db.String(64), unique=True, nullable=False, index=True)
    created_at = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    expires_at = db.Column(db.DateTime, nullable=False, index=True)
    used       = db.Column(db.Boolean, default=False, nullable=False)
    used_at    = db.Column(db.DateTime)

    def is_valid(self):
        return not self.used and datetime.datetime.utcnow() < self.expires_at

    def __repr__(self):
        return f"<EmailVerificationToken for User {self.user_id}>"


class RefreshToken(db.Model):
    """
    DB-backed refresh tokens with rotation-on-use and reuse detection,
    replacing a previous design where the refresh token was a stateless
    JWT reissued unchanged on every /refresh-token call for its full
    7-day life with no way to revoke or detect replay of a stolen token.

    Access tokens are UNCHANGED — still short-lived (30 min) stateless
    JWTs, since there's no benefit to making those DB-backed (they expire
    fast enough that revocation isn't the primary defense for them). Only
    the long-lived refresh token needed this.

    The raw token value is never stored — only its SHA-256 hash
    (`token_hash`), the same reasoning password hashing uses: a DB
    leak/dump should not itself hand out usable long-lived credentials.
    This differs deliberately from PasswordResetToken/
    EmailVerificationToken (which store the raw value), because those are
    short-lived (1h / 5h) and single-use-then-dead, so the exposure
    window and blast radius are both much smaller; a refresh token is
    valid for 7 days and is exactly the kind of long-lived bearer
    credential worth hashing at rest.

    family_id groups every token descended from one original login via
    rotation — issuing a new refresh token on each /refresh-token call
    keeps the same family_id, so the whole chain can be revoked together
    (logout revokes its family; a detected replay of an already-rotated
    token revokes its family too, since that's a strong signal of theft).
    """
    __tablename__ = "refresh_tokens"

    id            = db.Column(db.Integer, primary_key=True)
    user_id       = db.Column(db.Integer, db.ForeignKey('users.id', ondelete="CASCADE"), nullable=False, index=True)
    token_hash    = db.Column(db.String(64), unique=True, nullable=False, index=True)  # sha256 hex digest
    family_id     = db.Column(db.String(64), nullable=False, index=True)
    created_at    = db.Column(db.DateTime, default=datetime.datetime.utcnow)
    expires_at    = db.Column(db.DateTime, nullable=False)
    revoked       = db.Column(db.Boolean, default=False, nullable=False, index=True)
    revoked_at    = db.Column(db.DateTime, nullable=True)
    replaced_by_id= db.Column(db.Integer, db.ForeignKey('refresh_tokens.id'), nullable=True)

    __table_args__ = (
        db.Index("idx_refresh_family", "family_id"),
        db.Index("idx_refresh_user_revoked", "user_id", "revoked"),
    )

    def is_valid(self):
        return not self.revoked and datetime.datetime.utcnow() < self.expires_at

    def __repr__(self):
        return f"<RefreshToken for User {self.user_id} family={self.family_id[:8]}>"
