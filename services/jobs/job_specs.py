"""
services/jobs/job_specs.py

Central place for this phase's RQ Retry() policies — one named
constant per job, imported by every enqueue call site instead of each
call site inventing its own retry numbers inline. Mirrors
rate_limit_service.py's own RateLimitTier pattern (named policies,
picked by name at the call site) for the identical reason: one place
to see/change every job's retry policy, not scattered inline literals.

See BACKGROUND_JOBS.md §3.4 for why each policy's max attempts /
backoff intervals were chosen per job.
"""

from rq import Retry

# send_email_job: 3 attempts total (1 original + 2 retries), backing off
# 10s then 60s. Balances "genuinely transient SMTP hiccups get a fair
# chance" against "don't let a permanently-broken mail config retry
# forever."
EMAIL_RETRY = Retry(max=3, interval=[10, 60])

# cleanup_expired_activity_feed_job: 3 attempts, longer backoff (30s,
# 300s) appropriate for a DB-connection-blip failure mode, which
# benefits from more time passing before retry than an SMTP hiccup does.
ACTIVITY_FEED_CLEANUP_RETRY = Retry(max=3, interval=[30, 300])

# alert_stale_ai_conversations_job: 2 attempts, fixed 60s backoff —
# lowest-stakes job in this phase (read-only, weekly, alert-only); 2
# attempts is enough to ride out a momentary DB blip without
# over-engineering retry policy for a job whose worst-case failure is
# "one log line is late."
STALE_CONVERSATION_ALERT_RETRY = Retry(max=2, interval=[60])

# purge_stale_auth_data_job: daily, idempotent, bounded batches -- same profile
# as the activity feed cleanup.
AUTH_CLEANUP_RETRY = Retry(max=3, interval=[30, 300])

# expire_help_requests_job: cheap, idempotent single UPDATE that reruns every
# 15 minutes anyway, so a failed run is self-healing; 2 quick attempts are
# enough to ride out a momentary DB blip.
HELP_REQUEST_EXPIRY_RETRY = Retry(max=2, interval=[30])

# purge_archived_ai_conversations_job: daily, idempotent, bounded batches (LRN-11).
AI_ARCHIVE_PURGE_RETRY = Retry(max=3, interval=[30, 300])

# purge_orphan_message_uploads_job: daily, idempotent (an already-removed
# upload row simply isn't selected again), bounded batches.
MESSAGE_UPLOAD_SWEEP_RETRY = Retry(max=3, interval=[30, 300])

# purge_old_notifications_job: daily, idempotent, bounded batches -- same profile
# as the other cleanup jobs.
NOTIFICATION_CLEANUP_RETRY = Retry(max=3, interval=[30, 300])

# deliver_push_notification_job: a transient Firebase failure is retried briefly;
# after that the notification still exists in the app, so giving up is fine.
PUSH_DELIVERY_RETRY = Retry(max=2, interval=[10, 60])

# check_badges_job: 3 attempts (10s, 60s backoff). The job is idempotent
# (already-earned badges are skipped, duplicates are absorbed by the
# UNIQUE(user_id, badge_id) constraint), so retrying after a transient DB
# or Redis blip is always safe.
BADGE_CHECK_RETRY = Retry(max=3, interval=[10, 60])

# delete_storage_assets_job: removes Cloudinary files of deleted posts/comments.
# 3 attempts, 30s then 5min backoff — a transient Cloudinary/API failure gets
# a fair chance; a permanently missing asset is treated as success by the job.
STORAGE_CLEANUP_RETRY = Retry(max=3, interval=[30, 300])

# prune_old_user_activity_job: daily, idempotent, bounded batches.
USER_ACTIVITY_PRUNE_RETRY = Retry(max=3, interval=[30, 300])
