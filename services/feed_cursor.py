"""
services/feed_cursor.py

Opaque keyset cursors for the post feed.

A cursor remembers the *sort key of the last row returned* so the next page
can ask the database for "everything strictly after that key". The key must
match the ORDER BY exactly, including a unique tie-breaker (the post id),
otherwise pages repeat or skip rows:

  recent / connections / department / unsolved:  (posted_at DESC, id DESC)
  trending:                          (score DESC, posted_at DESC, id DESC)

The score is an integer (see TRENDING_SCORE_SQL in the route) so equality
comparisons are exact on every database.

Cursors are urlsafe-base64 JSON. Pre-existing cursors (a bare ISO timestamp)
are still accepted for non-trending filters so a page open during a deploy
keeps scrolling.
"""
import base64
import datetime
import json


class InvalidCursor(ValueError):
    pass


def encode(post, score=None):
    payload = {"t": post.posted_at.isoformat(), "i": post.id}
    if score is not None:
        payload["s"] = int(score)
    raw = json.dumps(payload, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode()


def decode(cursor):
    """Return {"t": datetime, "i": int|None, "s": int|None}; raise InvalidCursor."""
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
    except Exception as exc:
        raise InvalidCursor("Invalid cursor") from exc
    try:  # legacy format: bare ISO timestamp
        return {"t": datetime.datetime.fromisoformat(raw), "i": None, "s": None}
    except ValueError:
        pass
    try:
        data = json.loads(raw)
        t = datetime.datetime.fromisoformat(data["t"])
        i = data.get("i")
        s = data.get("s")
        if i is not None and (isinstance(i, bool) or not isinstance(i, int)):
            raise ValueError
        if s is not None and (isinstance(s, bool) or not isinstance(s, int)):
            raise ValueError
        return {"t": t, "i": i, "s": s}
    except (ValueError, KeyError, TypeError) as exc:
        raise InvalidCursor("Invalid cursor") from exc
