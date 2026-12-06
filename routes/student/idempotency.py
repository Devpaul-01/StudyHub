"""
routes/student/idempotency.py

``@idempotent(scope)`` — make a create endpoint safe to retry.

A client that loses the response (timeout, dropped connection, double click,
two tabs) cannot tell whether its POST was processed, and retrying creates a
duplicate post/comment. This decorator makes the second identical request
return the *first* request's response instead of running again.

How requests are matched (per user, per scope):
  1. an explicit ``Idempotency-Key`` header (kept 24 h), else
  2. a fingerprint of the JSON body (kept 30 s) — catches retries from clients
     that don't send a key.

State lives in Redis so it works across workers/instances:
  SET key "pending" NX EX 60   -> this request owns the key and runs
  key == "pending"             -> same request still running  -> 409
  key == stored response       -> replay it (header Idempotent-Replay: true)
Only successful (< 400) responses are kept; failures release the key so the
client can retry. If Redis is unavailable the decorator is a no-op (fail
open): availability matters more than duplicate protection.

Apply BELOW @token_required (it needs ``current_user``).
"""
import hashlib
import json
import logging
from functools import wraps

from flask import request, make_response

from extensions import redis_client
from routes.student.helpers import error_response

logger = logging.getLogger(__name__)

KEY_TTL_SECONDS = 24 * 3600
FINGERPRINT_TTL_SECONDS = 30
PENDING_TTL_SECONDS = 60
_PENDING = "pending"


def _redis_key(scope, user_id):
    header = (request.headers.get("Idempotency-Key") or "").strip()
    if header:
        if len(header) > 128:
            return None, 0
        return f"idem:{scope}:{user_id}:k:{header}", KEY_TTL_SECONDS
    body = request.get_data(cache=True) or b""
    digest = hashlib.sha256(body).hexdigest()
    return f"idem:{scope}:{user_id}:f:{digest}", FINGERPRINT_TTL_SECONDS


def idempotent(scope):
    def decorator(fn):
        @wraps(fn)
        def wrapper(current_user, *args, **kwargs):
            client = redis_client
            if client is None or request.method != "POST":
                return fn(current_user, *args, **kwargs)
            try:
                key, ttl = _redis_key(scope, current_user.id)
                if key is None:
                    return error_response("Idempotency-Key too long", 400)
                if not client.set(key, _PENDING, nx=True, ex=PENDING_TTL_SECONDS):
                    stored = client.get(key)
                    stored = stored.decode() if isinstance(stored, bytes) else stored
                    if stored in (None, _PENDING):
                        return error_response("A request with this key is already being processed", 409)
                    saved = json.loads(stored)
                    replay = make_response(saved["body"], saved["status"])
                    replay.mimetype = saved.get("mimetype", "application/json")
                    replay.headers["Idempotent-Replay"] = "true"
                    return replay
            except Exception:
                logger.warning("[IDEMPOTENCY] redis unavailable, running without protection", exc_info=True)
                return fn(current_user, *args, **kwargs)

            try:
                response = make_response(fn(current_user, *args, **kwargs))
            except Exception:
                _release(client, key)
                raise
            try:
                if response.status_code < 400:
                    client.set(key, json.dumps({
                        "status": response.status_code,
                        "body": response.get_data(as_text=True),
                        "mimetype": response.mimetype,
                    }), ex=ttl)
                else:
                    _release(client, key)
            except Exception:
                logger.warning("[IDEMPOTENCY] could not store response", exc_info=True)
            return response
        return wrapper
    return decorator


def _release(client, key):
    try:
        client.delete(key)
    except Exception:
        pass
