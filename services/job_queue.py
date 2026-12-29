"""
services/job_queue.py

RQ (Redis Queue) wrapper — the durable-job equivalent of
extensions.py::redis_client / distributed_lock.py's Redis usage
pattern. This is the ONLY file that constructs rq.Queue instances;
every job-enqueuing call site imports the named queues from here,
never constructs its own Queue(...).

Named queues, matching the job categories (see BACKGROUND_JOBS.md §3):
  - email_queue:       password reset / verification / waitlist /
                        referral-milestone email sends
  - push_queue:         push-notification delivery after commit
  - badge_queue:        per-user badge evaluation, enqueued after the
                        events that change badge inputs
                        (services/badge_triggers.py)
  - maintenance_queue:  scheduled cleanup/alert jobs enqueued by
                        scheduler.py

Queues and workers share their own binary connection to REDIS_URL (see
_redis_connection_for_queues for why extensions.redis_client cannot be used).

Per services/__init__.py's layering rule: no Flask imports, no
request/session/g.
"""

from rq import Queue


# Job timeout ceilings — RQ's own per-job "kill if it runs longer than
# this" guard, distinct from retry count (see services/jobs/job_specs.py's
# per-job retry configuration). Chosen per queue based on the slowest
# job that queue is expected to run — see BACKGROUND_JOBS.md §3 for why
# each number was picked.
EMAIL_JOB_TIMEOUT_SECONDS = 30          # SMTP send, generous vs. realistic send time
PUSH_JOB_TIMEOUT_SECONDS = 30           # one FCM call
BADGE_JOB_TIMEOUT_SECONDS = 60          # one user's badge evaluation (~tens of cheap queries)
MAINTENANCE_JOB_TIMEOUT_SECONDS = 600   # batched DB scan/delete, see BACKGROUND_JOBS.md §3.2 batch sizing

import os
import redis as _redis_module


def _redis_connection_for_queues():
    """
    A connection of the queues' own, never extensions.redis_client: that one
    decodes every reply as text, and RQ job payloads are binary. No connection
    attempt happens here, so this never raises if the server is unreachable.
    """
    redis_url = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
    extra = {}
    if redis_url.startswith("rediss://") and os.environ.get("REDIS_SSL_INSECURE", "false").lower() == "true":
        extra["ssl_cert_reqs"] = None
    return _redis_module.from_url(redis_url, **extra)


# Workers must use this too: job payloads are binary, so they cannot be read through
# extensions.redis_client, which decodes every reply as text.
queue_connection = _queue_connection = _redis_connection_for_queues()

email_queue = Queue(
    "sh:1:rq:email",
    connection=_queue_connection,
    default_timeout=EMAIL_JOB_TIMEOUT_SECONDS,
)

push_queue = Queue(
    "sh:1:rq:push",
    connection=_queue_connection,
    default_timeout=PUSH_JOB_TIMEOUT_SECONDS,
)

badge_queue = Queue(
    "sh:1:rq:badges",
    connection=_queue_connection,
    default_timeout=BADGE_JOB_TIMEOUT_SECONDS,
)

maintenance_queue = Queue(
    "sh:1:rq:maintenance",
    connection=_queue_connection,
    default_timeout=MAINTENANCE_JOB_TIMEOUT_SECONDS,
)
