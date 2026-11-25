"""
Input validation for direct-message payloads.

Everything a client sends over the socket is untrusted: `resources` is
stored verbatim and later rendered into other users' pages, and
`client_temp_id` is echoed to the recipient. These helpers normalise the
payload to a strict shape and raise :class:`MessageValidationError` with a
user-safe message on anything unexpected.
"""
from __future__ import annotations

import os
import re
from urllib.parse import urlparse

MAX_BODY_LENGTH = 5000
MAX_RESOURCES = 10
MAX_FILENAME_LENGTH = 255
ALLOWED_RESOURCE_TYPES = frozenset({"image", "video", "audio", "document", "file"})
_CLIENT_TEMP_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
_RESOURCE_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
_PUBLIC_ID_RE = re.compile(r"^[A-Za-z0-9_\-./]{1,255}$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

# Attachments are only ever created by /messages/upload, which stores them on
# Cloudinary, so anything else is rejected rather than rendered.
ALLOWED_RESOURCE_HOSTS = frozenset({"res.cloudinary.com"})


class MessageValidationError(ValueError):
    """Raised with a message that is safe to show to the sender."""


def validate_client_temp_id(value) -> str | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str) or not _CLIENT_TEMP_ID_RE.match(value):
        raise MessageValidationError("Invalid client_temp_id")
    return value


def validate_body(value) -> str:
    """Return the trimmed body (control characters removed).

    The text is stored as typed; HTML-escaping is the renderer's job.
    """
    if value is None:
        return ""
    if not isinstance(value, str):
        raise MessageValidationError("Message body must be text")
    cleaned = _CONTROL_CHARS_RE.sub("", value).strip()
    if len(cleaned) > MAX_BODY_LENGTH:
        raise MessageValidationError(
            f"Message too long (max {MAX_BODY_LENGTH} characters)"
        )
    return cleaned


def _validate_url(url) -> str:
    if not isinstance(url, str) or len(url) > 2048:
        raise MessageValidationError("Invalid attachment URL")
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname not in ALLOWED_RESOURCE_HOSTS:
        raise MessageValidationError("Invalid attachment URL")
    if any(ch in url for ch in ('"', "'", "<", ">", " ", "\\", "\n", "\r")):
        raise MessageValidationError("Invalid attachment URL")
    cloud = os.environ.get("CLOUDINARY_CLOUD_NAME")
    if cloud and not parsed.path.startswith(f"/{cloud}/"):
        raise MessageValidationError("Invalid attachment URL")
    return url


def validate_resources(resources) -> list[dict]:
    """Return a cleaned copy of ``resources`` containing only known keys."""
    if resources in (None, []):
        return []
    if not isinstance(resources, list):
        raise MessageValidationError("Invalid attachments")
    if len(resources) > MAX_RESOURCES:
        raise MessageValidationError(f"Too many attachments (max {MAX_RESOURCES})")

    cleaned = []
    for item in resources:
        if not isinstance(item, dict):
            raise MessageValidationError("Invalid attachments")
        rtype = item.get("type")
        if rtype not in ALLOWED_RESOURCE_TYPES:
            raise MessageValidationError("Invalid attachment type")

        entry = {"type": rtype, "url": _validate_url(item.get("url"))}

        filename = item.get("filename")
        if filename is not None:
            if not isinstance(filename, str) or len(filename) > MAX_FILENAME_LENGTH:
                raise MessageValidationError("Invalid attachment filename")
            entry["filename"] = _CONTROL_CHARS_RE.sub("", filename)

        size = item.get("size")
        if size is not None:
            if isinstance(size, bool) or not isinstance(size, int) or size < 0:
                raise MessageValidationError("Invalid attachment size")
            entry["size"] = size

        rid = item.get("id")
        if rid is not None:
            if not isinstance(rid, str) or not _RESOURCE_ID_RE.match(rid):
                raise MessageValidationError("Invalid attachment id")
            entry["id"] = rid

        public_id = item.get("cloudinary_public_id")
        if public_id is not None:
            if not isinstance(public_id, str) or not _PUBLIC_ID_RE.match(public_id):
                raise MessageValidationError("Invalid attachment id")
            entry["cloudinary_public_id"] = public_id

        cleaned.append(entry)
    return cleaned
