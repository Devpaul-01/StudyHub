"""
Per-route upload size limits.

MAX_CONTENT_LENGTH (16 MB) applies to every request. Routes that accept larger
files raise it for themselves; without that, their own larger limit is never
reached and the caller gets an unexplained failure.
"""
from functools import wraps

from flask import jsonify, request

# Room for multipart boundaries, part headers and small text fields.
MULTIPART_OVERHEAD = 64 * 1024


def upload_limit(max_file_bytes: int):
    """Place below the auth decorator, so the larger limit is only granted to signed-in callers."""
    def decorate(view):
        @wraps(view)
        def wrapper(*args, **kwargs):
            limit = max_file_bytes + MULTIPART_OVERHEAD
            request.max_content_length = limit
            # Answer here: the routes' catch-all handlers would turn Werkzeug's 413 into a 500.
            if request.content_length is not None and request.content_length > limit:
                return jsonify({
                    "status": "error",
                    "message": f"File is too large (maximum {max_file_bytes // (1024 * 1024)} MB).",
                }), 413
            return view(*args, **kwargs)
        return wrapper
    return decorate
