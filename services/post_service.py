"""
services/post_service.py

Document 1 §2.3 / Document 2 §3.10. Pure/business-logic helper functions
extracted from posts.py's "HELPER FUNCTIONS" section — mentions detection,
spam-check, activity tracking, and reaction-count bookkeeping. These have
no Flask/route dependency and are reused (or reusable) beyond a single
route body, which per Document 2 §4's decision test puts them squarely in
the service layer.

Moved verbatim (no behavior change) from posts.py:
    - extract_public_id
    - detect_and_create_mentions
    - check_spam
    - update_user_activity

AUDIT §4.2 FIX: update_post_reaction_count removed entirely (was dead
code — zero call sites anywhere in the codebase; react_to_post hardcodes
reaction_type="like" via a single like-toggle that intentionally replaced
the multi-reaction system this function belonged to; see that route's own
docstring). It also contained a latent bug — `post.helpful_count` doesn't
exist as an attribute on the Post model — confirming it was never
actually exercised in practice.
    - (check_helpful_milestones was removed: it had no callers, and helpful
      badges are evaluated by services/badge_triggers.py. It was moved in
      the Phase 1 remediation pass, now
      that services/badge_service.py exists — it previously stayed in
      posts.py because moving it here would have made this service import
      from routes/*, violating Document 2 §2's dependency rule. Now calls
      badge_service.check_and_award_badge(...) instead of
      routes.student.badges.check_and_award_badge(...).)

Per Document 2 §5's transaction-boundary convention: these functions
mutate the session (db.session.add / attribute assignment) but do NOT
call db.session.commit() — that stays the calling route's responsibility,
same as their original behavior in posts.py.

Per Document 2 §2's layering rule: no Flask imports, no `request`/`session`/`g`.

Phase 5a addition — popular_tags:
    Per Document 4 §3.4/§4 (C-3), popular_tags is a full-table-scan-and-
    count-in-Python utility. It's a posts.py/search.py-adjacent utility
    rather than strictly a "search" function, so per Document 4's C-3 note
    it's consolidated here rather than into services/search_service.py.
    Wrapped in @cache_service.cached(..., ttl_seconds=300) per Document 4
    §2.2's first-rollout-targets list — this is the first real beneficiary
    of Role B caching described there. No schema redesign (e.g. a
    normalized post_tags table) is attempted this phase; caching solves
    the request-rate problem Document 4 §4 (C-3) cares about without also
    taking on that larger, separate change.
"""

import re
import datetime
from collections import Counter

from models import User, Post, Comment, Mention, UserActivity
from extensions import db
from services.post_validation import MAX_MENTIONS
from services import notification_service
from services.cache_service import cached
from services.time_utils import utc_today


def extract_public_id(url):
    """Extract a Cloudinary public_id from a delivery URL."""
    # remove query params
    url = url.split("?")[0]

    # remove extension (.jpg, .png, .mp4, etc)
    public_id = re.sub(r'\.[^.]+$', '', url)

    # get everything after /upload/v123456/
    public_id = re.split(r'/upload/v\d+/', public_id)[-1]

    return public_id


_CLOUDINARY_TYPE = re.compile(r"^/[^/]+/(?P<rtype>image|video|raw)/upload/(?P<tail>.+)$")
_CLOUDINARY_VERSIONED = re.compile(r"^(?:[^/]+/)*?v\d+/(?P<pid>.+)$")


def cloudinary_asset_from_resource(resource):
    """Map a stored post/comment resource to a Cloudinary asset descriptor.

    Returns {"public_id", "resource_type"} or None when the resource is not a
    Cloudinary delivery URL (e.g. a /static/ path). Image/video public ids have
    their file extension stripped; raw assets keep it (Cloudinary stores raw
    public ids with the extension).
    """
    from urllib.parse import urlparse
    url = resource.get("url") if isinstance(resource, dict) else resource
    if not isinstance(url, str):
        return None
    try:
        parsed = urlparse(url)
    except ValueError:
        return None
    host = (parsed.hostname or "").lower()
    if not (host == "cloudinary.com" or host.endswith(".cloudinary.com")):
        return None
    match = _CLOUDINARY_TYPE.match(parsed.path)
    if not match:
        return None
    tail = match.group("tail")
    versioned = _CLOUDINARY_VERSIONED.match(tail)  # skips optional transformation segments
    public_id = versioned.group("pid") if versioned else tail
    resource_type = match.group("rtype")
    if resource_type != "raw":
        public_id = re.sub(r"\.[^./]+$", "", public_id)
    return {"public_id": public_id, "resource_type": resource_type}


def collect_cloudinary_assets(resource_lists):
    """Unique Cloudinary assets referenced by any of the given resource lists."""
    seen, assets = set(), []
    for resources in resource_lists:
        for resource in resources or []:
            asset = cloudinary_asset_from_resource(resource)
            if asset and (asset["public_id"], asset["resource_type"]) not in seen:
                seen.add((asset["public_id"], asset["resource_type"]))
                assets.append(asset)
    return assets


def enqueue_asset_cleanup(assets):
    """Delete storage assets after the DB commit that removed their owners.

    Preferred path is the durable RQ maintenance queue (retried per
    STORAGE_CLEANUP_RETRY). If the queue/Redis is unavailable, fall back to a
    single best-effort inline attempt so files are not leaked just because
    Redis is down. Never raises: a storage problem must not fail the request
    whose DB work already committed.
    """
    if not assets:
        return
    import logging
    log = logging.getLogger(__name__)
    from services.jobs.storage_jobs import delete_storage_assets_job
    try:
        from services.job_queue import maintenance_queue
        from services.jobs.job_specs import STORAGE_CLEANUP_RETRY
        maintenance_queue.enqueue(delete_storage_assets_job, assets, retry=STORAGE_CLEANUP_RETRY)
        return
    except Exception:
        log.warning("[STORAGE_CLEANUP_ENQUEUE_FAILED] falling back to inline delete", exc_info=True)
    try:
        delete_storage_assets_job(assets)
    except Exception:
        log.error("[STORAGE_CLEANUP_INLINE_FAILED] %d asset(s) may be orphaned", len(assets), exc_info=True)


def extract_mentioned_usernames(text_content, limit=MAX_MENTIONS):
    """Unique lower-cased @usernames in order of appearance, at most ``limit``."""
    seen = []
    for match in re.finditer(r'@([a-zA-Z0-9_]{3,20})', text_content or ""):
        name = match.group(1).lower()
        if name not in seen:
            seen.append(name)
            if len(seen) == limit:
                break
    return seen


def detect_and_create_mentions(text_content, created_by_id, content_type, content_id,
                               remove_stale=False):
    """
    Detect @username mentions in text, create Mention records and notify the
    users who are mentioned *for the first time*.

    Idempotent per (content, mentioned user): calling it again with the same
    text creates nothing and notifies nobody, so editing content (typo fix)
    does not re-notify people. With ``remove_stale=True`` (edit flows) Mention
    rows for users no longer mentioned are removed.

    At most MAX_MENTIONS distinct users are processed per call (bounds the
    notification fan-out a single post/comment can trigger). Users are looked
    up with one query, existing mentions with one more.

    Args:
        text_content: Text to scan for mentions
        created_by_id: ID of user who created the content
        content_type: "post", "comment", or "thread_message"
        content_id: ID of the content (post_id, comment_id, etc)

    Returns the ids of the users newly mentioned by this call.
    """
    names = extract_mentioned_usernames(text_content)

    existing = Mention.query.filter_by(
        mentioned_in_type=content_type, mentioned_in_id=content_id,
        mentioned_by_user_id=created_by_id,
    ).all()
    existing_ids = {m.mentioned_user_id for m in existing}

    users = User.query.filter(User.username.in_(names)).all() if names else []
    wanted = {u.id: u for u in users if u.id != created_by_id}

    if remove_stale:
        for m in existing:
            if m.mentioned_user_id not in wanted:
                db.session.delete(m)

    creator = User.query.get(created_by_id)
    newly_mentioned = []
    for user_id in wanted:
        if user_id in existing_ids:
            continue
        db.session.add(Mention(
            mentioned_in_type=content_type,
            mentioned_in_id=content_id,
            mentioned_user_id=user_id,
            mentioned_by_user_id=created_by_id,
        ))
        # notification_service.notify is the single funnel point (settings,
        # blocks, links and the after-commit push all apply there).
        notification_service.notify(
            user_id=user_id,
            title=f"{creator.name} mentioned you",
            body=f"{creator.name} mentioned you in a {content_type}",
            notification_type="mention",
            related_type=content_type,
            related_id=content_id,
            actor_id=created_by_id,
        )
        newly_mentioned.append(user_id)

    return newly_mentioned


def check_spam(user_id, content_type="post"):
    """
    Simple spam detection - rate limiting

    Returns: (is_spam: bool, reason: str)
    """
    now = datetime.datetime.utcnow()
    hour_ago = now - datetime.timedelta(hours=1)

    # Check posts in last hour
    if content_type == "post":
        recent_posts = Post.query.filter(
            Post.student_id == user_id,
            Post.posted_at >= hour_ago
        ).count()

        if recent_posts >= 10:  # Max 10 posts per hour
            return True, "Too many posts in short time"

    # Check comments in last hour
    elif content_type == "comment":
        recent_comments = Comment.query.filter(
            Comment.student_id == user_id,
            Comment.posted_at >= hour_ago
        ).count()

        if recent_comments >= 30:  # Max 30 comments per hour
            return True, "Too many comments in short time"

    return False, None


_ACTIVITY_DELTAS = {
    # activity_type: (column, score points)
    "post": ("posts_created", 5),
    "comment": ("comments_created", 2),
}


def update_user_activity(user_id, activity_type):
    """
    Update or create the user's daily activity record (activity heatmap and
    streak tracking).

    Concurrency-safe: the row is created with INSERT ... ON CONFLICT DO
    NOTHING (the table has UNIQUE(user_id, activity_date)), so two requests
    that are both "the first activity of the day" cannot make one of them fail
    with an IntegrityError, and the counters are bumped with relative UPDATEs
    so concurrent increments are not lost. The day is the UTC date, like every
    other timestamp in the app.
    """
    today = utc_today()

    dialect = db.engine.dialect.name
    values = dict(
        user_id=user_id, activity_date=today, posts_created=0, comments_created=0,
        threads_joined=0, messages_sent=0, helpful_count=0, activity_score=0,
    )
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as dialect_insert
    elif dialect == "sqlite":
        from sqlalchemy.dialects.sqlite import insert as dialect_insert
    else:  # pragma: no cover - other dialects: best effort
        dialect_insert = None

    if dialect_insert is not None:
        db.session.execute(
            dialect_insert(UserActivity).values(**values)
            .on_conflict_do_nothing(index_elements=["user_id", "activity_date"])
        )
    elif not UserActivity.query.filter_by(user_id=user_id, activity_date=today).first():
        db.session.add(UserActivity(**values))
        db.session.flush()

    delta = _ACTIVITY_DELTAS.get(activity_type)
    if delta:
        column, points = delta
        col = getattr(UserActivity, column)
        UserActivity.query.filter_by(user_id=user_id, activity_date=today).update({
            column: db.func.coalesce(col, 0) + 1,
            UserActivity.activity_score: db.func.coalesce(UserActivity.activity_score, 0) + points,
        }, synchronize_session=False)

    return UserActivity.query.filter_by(user_id=user_id, activity_date=today).first()


# How many distinct tags the cached ranking keeps. The cache entry therefore
# has a fixed, small size no matter how many posts or distinct tags exist.
POPULAR_TAGS_CACHE_SIZE = 200

_POPULAR_TAGS_SQL_POSTGRES = """
    SELECT lower(btrim(e #>> '{}')) AS tag, COUNT(*) AS cnt
    FROM posts p
    CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(p.tags::jsonb) = 'array' THEN p.tags::jsonb ELSE '[]'::jsonb END
    ) AS e
    WHERE p.tags IS NOT NULL AND jsonb_typeof(e) = 'string'
    GROUP BY 1
    HAVING lower(btrim(e #>> '{}')) <> ''
    ORDER BY cnt DESC, tag ASC
    LIMIT :n
"""

_POPULAR_TAGS_SQL_SQLITE = """
    SELECT lower(trim(j.value)) AS tag, COUNT(*) AS cnt
    FROM posts p, json_each(p.tags) AS j
    WHERE p.tags IS NOT NULL AND json_valid(p.tags) AND json_type(p.tags) = 'array'
      AND j.type = 'text'
    GROUP BY 1
    HAVING lower(trim(j.value)) <> ''
    ORDER BY cnt DESC, tag ASC
    LIMIT :n
"""


def _popular_tags_from_rows(rows):
    """Portable fallback: count in Python, ignoring anything that isn't a string tag."""
    counter = Counter()
    for (tags,) in rows:
        if not isinstance(tags, list):
            continue
        for tag in tags:
            if isinstance(tag, str) and tag.strip():
                counter[tag.strip().lower()] += 1
    return counter.most_common(POPULAR_TAGS_CACHE_SIZE)


@cached("popular_tags", ttl_seconds=300)
def _popular_tags_full():
    """
    The most-used tags across all posts (top POPULAR_TAGS_CACHE_SIZE), most
    popular first, as [{"tag": str, "count": int}, ...].

    The ranking is computed by the database (one aggregate query returning at
    most POPULAR_TAGS_CACHE_SIZE rows) instead of loading every post's tag
    list into Python, and is cached in Redis for 5 minutes so all workers
    share one entry. Because the query is a single bounded aggregate, a cache
    miss stampede costs a handful of cheap queries rather than N full scans.

    Anything that is not a string tag (legacy rows can hold numbers/objects)
    is ignored, so one bad row can never break the endpoints.
    """
    dialect = db.engine.dialect.name
    try:
        if dialect == "postgresql":
            result = db.session.execute(db.text(_POPULAR_TAGS_SQL_POSTGRES), {"n": POPULAR_TAGS_CACHE_SIZE})
        elif dialect == "sqlite":
            result = db.session.execute(db.text(_POPULAR_TAGS_SQL_SQLITE), {"n": POPULAR_TAGS_CACHE_SIZE})
        else:
            raise NotImplementedError(dialect)
        pairs = [(row[0], int(row[1])) for row in result]
    except Exception:
        db.session.rollback()
        pairs = _popular_tags_from_rows(db.session.query(Post.tags).filter(Post.tags.isnot(None)).all())
    return [{"tag": tag, "count": count} for tag, count in pairs]


def popular_tags(limit=20):
    """
    Return the most-used tags across all posts, most popular first,
    capped at `limit`.

    Tag popularity doesn't need to be near-real-time (Document 4 §2.2),
    so the underlying computation (_popular_tags_full) is cached for 5
    minutes — the existing full-table-scan-and-count-in-Python logic
    still runs, just at most once every 5 minutes instead of on every
    request, per Document 4 §4 (C-3)'s framing.

    `limit` is applied here, on every call, AFTER the cached (or freshly
    computed) full result is retrieved — so a cache hit with a different
    `limit` than a previous caller used still returns the correctly
    capped result, not a stale limit from whichever call happened to
    populate the cache first.

    Returns a list of dicts: [{"tag": str, "count": int}, ...].
    """
    full_result = _popular_tags_full()
    return full_result[:limit] if limit else full_result
