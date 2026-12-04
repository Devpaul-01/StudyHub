"""
services/post_validation.py

Shared input validation/normalisation for posts, comments and the post AI
endpoints. Pure functions — no Flask imports. Each ``clean_*`` helper either
returns a normalised value or raises :class:`ValidationError` whose message is
safe to show to the client.

Limits are module constants so they can be tuned in one place.
"""
import os
from urllib.parse import urlparse

TITLE_MIN = 5
TITLE_MAX = 200
POST_TEXT_MAX = 20000
COMMENT_TEXT_MAX = 5000
MAX_TAGS = 5
TAG_MAX_LEN = 30
MAX_RESOURCES = 10
FILENAME_MAX = 255
DEPARTMENT_MAX = 100
THREAD_TITLE_MAX = 200
THREAD_DESCRIPTION_MAX = 1000
THREAD_MIN_MEMBERS = 2
THREAD_MAX_MEMBERS = 50
MAX_MENTIONS = 10

POST_TYPES = ("question", "discussion", "announcement", "resource", "problem")
RESOURCE_TYPES = ("image", "video", "audio", "document", "link")

# Hosts resources may be served from (uploads go to Cloudinary). Extra hosts
# can be added with POST_RESOURCE_ALLOWED_HOSTS="cdn.example.com,files.example.com".
_DEFAULT_HOST_SUFFIXES = ("cloudinary.com",)


class ValidationError(ValueError):
    """Raised for invalid client input. ``str(exc)`` is client-safe."""


def _extra_hosts():
    raw = os.environ.get("POST_RESOURCE_ALLOWED_HOSTS", "")
    return tuple(h.strip().lower() for h in raw.split(",") if h.strip())


def _require_str(value, field):
    if not isinstance(value, str):
        raise ValidationError(f"{field} must be a string")
    return value


def clean_title(value, *, required=True):
    if value is None:
        value = ""
    title = _require_str(value, "Title").strip()
    if not title:
        if required:
            raise ValidationError("Title is required")
        return title
    if len(title) < TITLE_MIN:
        raise ValidationError(f"Title too short (minimum {TITLE_MIN} characters)")
    if len(title) > TITLE_MAX:
        raise ValidationError(f"Title too long (maximum {TITLE_MAX} characters)")
    return title


def clean_text(value, *, field="Content", max_len=POST_TEXT_MAX, required=False):
    if value is None:
        value = ""
    text = _require_str(value, field).strip()
    if required and not text:
        raise ValidationError(f"{field} is required")
    if len(text) > max_len:
        raise ValidationError(f"{field} too long (maximum {max_len} characters)")
    return text


def clean_post_type(value, default="discussion"):
    value = default if value is None else value
    if not isinstance(value, str) or value not in POST_TYPES:
        raise ValidationError(f"Invalid post type. Must be one of: {', '.join(POST_TYPES)}")
    return value


def clean_department(value):
    if value is None or value == "":
        return None
    text = _require_str(value, "Department").strip()
    if len(text) > DEPARTMENT_MAX:
        raise ValidationError(f"Department too long (maximum {DEPARTMENT_MAX} characters)")
    return text or None


def clean_tags(value):
    """Lower-cased, trimmed, de-duplicated list of at most MAX_TAGS short strings.

    Non-list input yields []. Non-string / empty / over-long items are dropped
    (lenient on purpose: the UI lets users type free text)."""
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        if not isinstance(item, str):
            continue
        tag = " ".join(item.strip().lower().split())
        if not tag or len(tag) > TAG_MAX_LEN or tag in out:
            continue
        out.append(tag)
        if len(out) == MAX_TAGS:
            break
    return out


def is_allowed_resource_url(url):
    """https URL on an allowed host, or a same-site /static/ path."""
    if not isinstance(url, str) or not url or len(url) > 2048:
        return False
    if url.startswith("/static/") and "//" not in url[len("/static/"):] and ".." not in url:
        return True
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        return False
    host = parsed.hostname.lower()
    for suffix in _DEFAULT_HOST_SUFFIXES:
        if host == suffix or host.endswith("." + suffix):
            return True
    return host in _extra_hosts()


def clean_resources(value):
    """Validate an attachments list; returns [{url, type, filename}, ...]."""
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValidationError("Resources must be a list")
    if len(value) > MAX_RESOURCES:
        raise ValidationError(f"Too many attachments (maximum {MAX_RESOURCES})")
    cleaned = []
    for item in value:
        if isinstance(item, str):  # legacy: bare URL
            item = {"url": item}
        if not isinstance(item, dict) or "url" not in item:
            raise ValidationError("Invalid attachment")
        url = item.get("url")
        if not is_allowed_resource_url(url):
            raise ValidationError("Attachment URL is not allowed")
        rtype = item.get("type", "document")
        if rtype not in RESOURCE_TYPES:
            rtype = "document"
        filename = item.get("filename", "file")
        filename = str(filename) if filename is not None else "file"
        cleaned.append({"url": url, "type": rtype, "filename": filename[:FILENAME_MAX] or "file"})
    return cleaned


def clean_thread_settings(data):
    """Validate optional thread-on-post fields. Returns a dict with defaults applied."""
    title = data.get("thread_title")
    description = data.get("thread_description")
    max_members = data.get("max_members")
    if max_members is None:  # UI sends null when the field is blank
        max_members = 10
    if title is not None:
        title = _require_str(title, "Thread title").strip()
        if len(title) > THREAD_TITLE_MAX:
            raise ValidationError(f"Thread title too long (maximum {THREAD_TITLE_MAX} characters)")
    if description is not None:
        description = _require_str(description, "Thread description").strip()
        if len(description) > THREAD_DESCRIPTION_MAX:
            raise ValidationError(
                f"Thread description too long (maximum {THREAD_DESCRIPTION_MAX} characters)")
    if (isinstance(max_members, bool) or not isinstance(max_members, int)
            or not THREAD_MIN_MEMBERS <= max_members <= THREAD_MAX_MEMBERS):
        raise ValidationError(
            f"max_members must be an integer between {THREAD_MIN_MEMBERS} and {THREAD_MAX_MEMBERS}")
    requires_approval = data.get("requires_approval", False)
    if not isinstance(requires_approval, bool):
        raise ValidationError("requires_approval must be a boolean")
    return {
        "title": title or None,
        "description": description or None,
        "max_members": max_members,
        "requires_approval": requires_approval,
    }


def clean_bool(value, field):
    if not isinstance(value, bool):
        raise ValidationError(f"{field} must be a boolean")
    return value
