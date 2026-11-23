"""
services/reputation_service.py

Document 2 §3.1. Owns point-awarding logic and milestone-checking, moved
out of routes/student/reputation.py.

Moved verbatim in behavior (with one deliberate change, see below) from
reputation.py:
    - REPUTATION_ACTIONS
    - award_reputation
    - check_and_award_milestone

Deliberate behavior change during this move (flagged explicitly per
Document 1 §1's principle of not silently bundling fixes into a pure
move): award_reputation() used to call db.session.commit() internally.
Per Document 2 §5's transaction-boundary convention, service functions
mutate the session but do NOT commit — that's the calling route's job, so
several operations in one request succeed or fail together as one
transaction. The commit has been REMOVED here.

This is a real behavior change for two existing call sites that relied on
the internal commit with nothing committing afterward:
    - posts.py::mark_comment_helpful (committed its own changes BEFORE
      calling award_reputation, with nothing after it — fixed alongside
      this move to commit after the award_reputation call instead)
    - reputation.py::award_reputation_endpoint (had no commit anywhere in
      its try block — fixed alongside this move to commit after the
      award_reputation call)
Both fixes ship in the same pass as this move since leaving either
uncommitted would silently stop persisting reputation changes — see the
route-level comments at each fixed call site for the specific diff.

check_and_award_milestone was already commit-free (it only ever calls
award_reputation, never touches db.session directly), so no change there.

Per Document 2 §2's layering rule: no Flask imports, no `request`/`session`/`g`.
Level-up notifications are built via services.notification_service.notify_level_up(...)
rather than constructed inline here, keeping the notification field-list in
exactly one place (matching how badge_service.check_and_award_badge already
calls notification_service.notify_badge_earned(...)).

REMEDIATION NOTE (Phase 1 correction pass): this module previously imported
get_reputation_level from routes.student.reputation_levels, which is a
services -> routes import and violates the one dependency rule this whole
migration depends on. reputation_levels.py has moved to
services/reputation_levels.py (routes/student/reputation_levels.py is now
just a re-export shim); this file imports from the new location.
"""

import logging

from sqlalchemy import event, select
from sqlalchemy.orm import Session
from models import User, ReputationHistory, Post
from extensions import db
from services.reputation_levels import get_reputation_level
from services import notification_service
from services import cache_service
from services.badge_triggers import schedule_badge_check

logger = logging.getLogger(__name__)


REPUTATION_ACTIONS = {
    "post_10_likes": {"points": 5, "description": "Post reached 10 likes"},
    "post_50_likes": {"points": 20, "description": "Post reached 50 likes"},
    "post_100_likes": {"points": 50, "description": "Post reached 100 likes"},
    "comment_marked_solution": {"points": 15, "description": "Comment marked as solution"},
    "comment_marked_helpful": {"points": 3, "description": "Comment marked helpful"},
    "post_marked_helpful": {"points": 5, "description": "Post marked helpful"},
    "post_disliked": {"points": -2, "description": "Post received dislike"},
    "content_reported": {"points": -10, "description": "Content reported"},
    "helpful_streak_7": {"points": 10, "description": "7 helpful reactions in a week"},
    "thread_created": {"points": 3, "description": "Created study thread"},
    "thread_completed": {"points": 10, "description": "Thread reached 10+ members"},
}


# Actions that currently have a call site (award_reputation / check_and_award_milestone).
# The remaining entries above are defined but not wired to any behaviour yet, so
# nothing may advertise them as a way to earn points.
AWARDED_ACTION_KEYS = (
    "comment_marked_solution",
    "comment_marked_helpful",
    "post_10_likes",
    "post_50_likes",
    "post_100_likes",
)

_TIP_TEMPLATES = {
    "comment_marked_solution": "💡 Answers marked as solutions earn {points} pts",
    "comment_marked_helpful": "⚡ Helpful comments earn {points} pts each",
    "post_10_likes": "📝 Posts reaching 10 likes earn {points} pts",
    "post_50_likes": "🏆 Posts reaching 50 likes earn {points} pts",
    "post_100_likes": "🌟 Posts reaching 100 likes earn {points} pts",
}


def awardable_actions():
    """REPUTATION_ACTIONS restricted to the actions that are really awarded."""
    return {key: REPUTATION_ACTIONS[key] for key in AWARDED_ACTION_KEYS}


def action_points(action_key):
    """Point value of an action (single source for notification/UI text)."""
    return REPUTATION_ACTIONS[action_key]["points"]


def scoring_tips():
    """Human-readable ways to earn points, built from REPUTATION_ACTIONS so the
    amounts cannot drift from what award_reputation actually pays, and limited
    to actions that are really awarded."""
    return [
        _TIP_TEMPLATES[key].format(points=REPUTATION_ACTIONS[key]["points"])
        for key in AWARDED_ACTION_KEYS
    ]


# ── Post-commit cache invalidation ───────────────────────────────────────────
_PENDING_INVALIDATIONS_KEY = "reputation_pending_cache_invalidations"
# Long enough to outlive every per-user cache entry (max TTL is 1 h).
_CACHE_VERSION_TTL_SECONDS = 7 * 24 * 3600


def invalidate_user_caches(user_id):
    """Drop a user's reputation-derived caches immediately.

    Exact-key deletes plus one version bump: every per-user leaderboard key
    embeds `sh:1:ver:{user_id}` (see cache_service.cached(version_key=...)),
    so a single INCR retires all of them with no keyspace SCAN.
    """
    cache_service.delete(f"sh:1:rep:me:{user_id}")
    cache_service.delete(f"sh:1:an:overview:{user_id}")
    cache_service.incr(f"sh:1:ver:{user_id}", ttl_seconds=_CACHE_VERSION_TTL_SECONDS)


def _schedule_user_cache_invalidation(user_id):
    """Remember to invalidate once the current transaction commits."""
    db.session.info.setdefault(_PENDING_INVALIDATIONS_KEY, set()).add(user_id)


@event.listens_for(Session, "after_commit")
def _run_pending_invalidations(session):
    for uid in session.info.pop(_PENDING_INVALIDATIONS_KEY, None) or ():
        invalidate_user_caches(uid)


@event.listens_for(Session, "after_rollback")
def _discard_pending_invalidations(session):
    session.info.pop(_PENDING_INVALIDATIONS_KEY, None)



def award_reputation(user_id, action_key, related_type=None, related_id=None, custom_points=None,
                     idempotency_key=None, once_per_related=False):
    """
    Award (or deduct) reputation points for a user and record the change
    in ReputationHistory. Creates a level-up Notification if this change
    crosses a reputation-level threshold.

    Does NOT commit — the caller's existing try/except/commit block stays
    in charge of the transaction (Document 2 §5). Every existing caller
    must ensure a db.session.commit() happens after this call (either
    their own, or the route's shared one) — see the module docstring above
    for the two call sites that needed a fix alongside this move.

    One-time awards: pass `idempotency_key` (e.g. "solution:42") and/or
    `once_per_related=True` and the award is skipped, returning None, if the
    same key was already used or this user already has an `action_key` row for
    the same related_type/related_id. `once_per_related` also covers rows
    written before idempotency keys existed. The check runs after the user row
    is locked, so concurrent attempts for one recipient serialize and only the
    first pays out; the unique index on the key is the backstop.

    Returns the ReputationHistory row (session-pending, not yet committed),
    or None if the user doesn't exist or no valid action/points were given.
    """
    action = REPUTATION_ACTIONS.get(action_key)
    if action is None and custom_points is None:
        logger.warning("award_reputation: unknown action %r (user_id=%s) -- ignored",
                       action_key, user_id)
        return None
    requested_points = custom_points if custom_points is not None else action["points"]
    if not requested_points:
        return None

    # Lock the user row for the rest of the transaction. The update below is
    # a read-modify-write on an absolute value, so without the lock two
    # concurrent awards both read the same starting total and one is lost,
    # leaving users.reputation permanently out of step with the ledger.
    # populate_existing forces a fresh read even if the row is already in
    # this session's identity map. SQLite ignores FOR UPDATE.
    user = db.session.execute(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if not user:
        return None

    if idempotency_key is not None and db.session.execute(
        select(ReputationHistory.id)
        .where(ReputationHistory.idempotency_key == idempotency_key)
        .limit(1)
    ).first():
        return None
    if once_per_related and related_id is not None and db.session.execute(
        select(ReputationHistory.id)
        .where(
            ReputationHistory.user_id == user_id,
            ReputationHistory.action == (action_key if action_key else "custom"),
            ReputationHistory.related_type == related_type,
            ReputationHistory.related_id == related_id,
        )
        .limit(1)
    ).first():
        return None

    reputation_before = user.reputation or 0
    user.reputation = max(0, reputation_before + requested_points)
    user.update_reputation_level()
    # Record what actually happened. When the floor at 0 engages the
    # requested delta (-10 on a 3-point user) is larger than the applied one
    # (-3); the ledger must sum to the total, so store the applied delta.
    points_change = user.reputation - reputation_before

    history = ReputationHistory(
        user_id=user_id,
        action=action_key if action_key else "custom",
        points_change=points_change,
        related_type=related_type,
        related_id=related_id,
        reputation_before=reputation_before,
        reputation_after=user.reputation,
        idempotency_key=idempotency_key,
    )
    db.session.add(history)

    # ── Cache invalidation (plan §5.1) ──────────────────────────────────
    # The acting user's own cached cards must never outlive this change, but
    # this function does not commit. Invalidating here would let a request
    # that reads between now and the caller's commit re-cache the OLD data
    # for a full TTL. So only *schedule* the invalidation; it runs from the
    # session's after_commit hook below and is dropped on rollback.
    #
    # Deliberately NOT invalidated: sh:1:lb:global:* (any period/department/
    # page). One user's change can shift everyone's relative rank, and
    # fan-out invalidation on nearly every gamification write would defeat
    # the cache. Those pages lag by their 60 s TTL by design.
    _schedule_user_cache_invalidation(user_id)

    old_level = get_reputation_level(reputation_before)
    new_level = get_reputation_level(user.reputation)
    leveled_up = old_level["name"] != new_level["name"]

    if leveled_up:
        # notify_level_up() calls db.session.add() + flush() only — it does
        # not commit, matching this function's own no-commit convention.
        notification_service.notify_level_up(user_id, new_level)
        # Reputation-threshold badges (e.g. Reputation Master) are evaluated
        # by a job once this transaction commits.
        schedule_badge_check(user_id)

    # Live-Activity addition: expose the level-up this function was
    # already computing (leveled_up, above) to callers, as plain
    # attributes on the ReputationHistory row rather than changing the
    # return type — every existing caller currently discards the return
    # value entirely (confirmed by reading all four call sites), so this
    # is additive and doesn't risk breaking anything that pattern-matches
    # or type-checks the old shape. A caller that wants to fire a
    # reputation_level_up activity only on an actual level-up checks
    # history.leveled_up; new_level_name is there so it doesn't need a
    # second get_reputation_level(user.reputation) call to get the name.
    history.leveled_up = leveled_up
    history.new_level_name = new_level["name"] if leveled_up else None

    logger.info(
        "reputation_award user_id=%s action=%s requested=%s applied=%s before=%s after=%s "
        "related=%s:%s key=%s leveled_up=%s",
        user_id, history.action, requested_points, points_change,
        reputation_before, user.reputation, related_type, related_id,
        idempotency_key, leveled_up,
    )

    return history


def reverse_reputation(user_id, action_key, related_type, related_id):
    """
    Take back the newest not-yet-reversed award of ``action_key`` for the
    given related object by appending a compensating (negative) ledger row,
    so the ledger stays append-only.

    Idempotent: each award can be reversed at most once (unique key
    ``rev:<award row id>``). Returns the new ReputationHistory row, or None
    if there was nothing to reverse. Does NOT commit.
    """
    awards = db.session.execute(
        select(ReputationHistory)
        .where(
            ReputationHistory.user_id == user_id,
            ReputationHistory.action == action_key,
            ReputationHistory.related_type == related_type,
            ReputationHistory.related_id == related_id,
            ReputationHistory.points_change > 0,
        )
        .order_by(ReputationHistory.id.desc())
    ).scalars().all()
    for award in awards:
        history = award_reputation(
            user_id, f"{action_key}_reversed", related_type, related_id,
            custom_points=-award.points_change,
            idempotency_key=f"rev:{award.id}",
        )
        if history is not None:       # None == this award was already reversed
            return history
    return None


# like-count threshold -> action key
_POST_LIKE_MILESTONES = {10: "post_10_likes", 50: "post_50_likes", 100: "post_100_likes"}


def check_and_award_milestone(user_id, post_id=None):
    """
    Award each like-count milestone the post has reached and not yet been
    paid for -- exactly once per (post, milestone), ever.

    The trigger is ``count >= threshold`` plus the ledger rather than an
    equality test on a mutable counter: like/unlike toggling around a
    boundary cannot re-award (the ledger remembers), and a counter that
    jumped past a boundary (two simultaneous likes) still pays the milestone
    it skipped. Rows written before idempotency keys existed are matched on
    (action, post) via ``once_per_related``.

    Does NOT commit -- same convention as award_reputation(). Returns the
    list of newly created history rows.
    """
    if not post_id:
        return []
    post = Post.query.get(post_id)
    if not post or post.student_id != user_id:
        return []

    count = post.positive_reactions_count or 0
    reached = [action for threshold, action in sorted(_POST_LIKE_MILESTONES.items()) if count >= threshold]
    if not reached:
        return []

    # One cheap read first so a popular post's likes do not each take the
    # author's row lock just to discover everything is already paid.
    already = {
        row[0]
        for row in db.session.execute(
            select(ReputationHistory.action).where(
                ReputationHistory.user_id == user_id,
                ReputationHistory.related_type == "post",
                ReputationHistory.related_id == post_id,
                ReputationHistory.action.in_(reached),
            )
        )
    }

    awarded = []
    for action_key in reached:
        if action_key in already:
            continue
        history = award_reputation(
            user_id, action_key, "post", post_id,
            idempotency_key=f"{action_key}:post:{post_id}",
            once_per_related=True,
        )
        if history is not None:
            awarded.append(history)
    return awarded
