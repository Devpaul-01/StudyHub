"""
services/thread_uploads.py
==========================
Server-side registry for thread attachments (audit TH-19), modelled on the
direct-message upload registry.

- register_upload(): called by the upload endpoint for every stored file
- resolve_attachments(): a message may only attach files the SENDER uploaded to
  THAT thread; url/name/type/size come from the registry, never from the client
- purge_files(): best-effort removal of files from storage
- delete_message_files() / delete_thread_files(): lifecycle cleanup
"""

from __future__ import annotations

import datetime
import os
import re

from models import ThreadMessage, ThreadMessageAttachment, ThreadUpload, db

MAX_UNATTACHED_UPLOADS_PER_USER = 20
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


class InvalidAttachmentError(ValueError):
    """A client-supplied attachment does not refer to a valid upload."""


def clean_filename(name) -> str:
    """Base name only, no control characters, at most 255 chars."""
    if not isinstance(name, str):
        return "file"
    base = os.path.basename(name.replace("\\", "/"))
    base = _CONTROL_CHARS_RE.sub("", base).strip()
    return base[:255] or "file"


def unattached_count(user_id: int) -> int:
    return ThreadUpload.query.filter_by(user_id=user_id, attached_at=None).count()


def register_upload(
    user_id: int, thread_id: int, *, public_id: str, resource_type: str,
    url: str, filename: str, category: str, size: int,
) -> ThreadUpload:
    row = ThreadUpload(
        user_id=user_id, thread_id=thread_id, public_id=public_id,
        resource_type=resource_type, url=url, filename=clean_filename(filename),
        category=category, size=size,
    )
    db.session.add(row)
    db.session.commit()
    return row


def resolve_attachments(user_id: int, thread_id: int, attachments) -> list[dict]:
    """
    Replace client-supplied attachment dicts with the server's records and mark
    the uploads as attached (the caller commits together with the message).
    Raises InvalidAttachmentError for anything that is not the sender's own,
    still unused upload in this thread.
    """
    if not attachments:
        return []

    refs: list[tuple[str, str]] = []          # ("public_id"|"url", value)
    for item in attachments:
        if not isinstance(item, dict):
            raise InvalidAttachmentError("Invalid attachment")
        public_id = item.get("cloudinary_public_id")
        url = item.get("attachment_url")
        if isinstance(public_id, str) and public_id:
            refs.append(("public_id", public_id))
        elif isinstance(url, str) and url:
            refs.append(("url", url))
        else:
            raise InvalidAttachmentError("Attachments must be uploaded first")

    public_ids = [v for k, v in refs if k == "public_id"]
    urls = [v for k, v in refs if k == "url"]
    rows = ThreadUpload.query.filter(
        ThreadUpload.user_id == user_id,
        ThreadUpload.thread_id == thread_id,
        db.or_(
            ThreadUpload.public_id.in_(public_ids or [""]),
            ThreadUpload.url.in_(urls or [""]),
        ),
    ).all()
    by_public = {r.public_id: r for r in rows}
    by_url = {r.url: r for r in rows}

    now = datetime.datetime.utcnow()
    resolved, used = [], set()
    for kind, value in refs:
        row = by_public.get(value) if kind == "public_id" else by_url.get(value)
        if row is None:
            raise InvalidAttachmentError("Attachment not found")
        if row.id in used or row.attached_at is not None:
            raise InvalidAttachmentError("Attachment was already used")
        used.add(row.id)
        row.attached_at = now
        resolved.append({
            "attachment_url":  row.url,
            "attachment_name": row.filename,
            "attachment_type": row.category,
            "attachment_size": row.size,
        })
    return resolved


def purge_files(rows) -> list:
    """
    Remove the files of ThreadUpload rows from storage; returns the rows whose
    file is gone (deleted or already absent). Never raises: an orphaned file is
    better than failing the user-facing operation, and the sweep retries.
    """
    from services.direct_message_service import destroy_attachment

    removed = []
    for row in rows:
        if destroy_attachment({
            "cloudinary_public_id": row.public_id,
            "type": row.resource_type if row.resource_type in ("image", "video") else "file",
        }):
            removed.append(row)
    return removed


def delete_message_files(thread_id: int, urls: list[str]) -> None:
    """Best-effort cleanup after a message (and its attachment rows) was deleted."""
    if not urls:
        return
    try:
        rows = ThreadUpload.query.filter(
            ThreadUpload.thread_id == thread_id, ThreadUpload.url.in_(urls)
        ).all()
        for row in purge_files(rows):
            db.session.delete(row)
        db.session.commit()
    except Exception:  # noqa: BLE001
        db.session.rollback()


def message_attachment_urls(message_ids: list[int]) -> list[str]:
    """Every attachment URL (new table + legacy columns) of the given messages."""
    if not message_ids:
        return []
    urls = {
        a.attachment_url for a in ThreadMessageAttachment.query.filter(
            ThreadMessageAttachment.message_id.in_(message_ids)).all() if a.attachment_url
    }
    urls.update(
        u for (u,) in db.session.query(ThreadMessage.attachment_url).filter(
            ThreadMessage.id.in_(message_ids), ThreadMessage.attachment_url.isnot(None)).all()
    )
    return list(urls)


_CLOUDINARY_URL_RE = re.compile(
    r"^https://res\.cloudinary\.com/[^/]+/(image|video|raw)/upload/(?:v\d+/)?(.+)$"
)


def cloudinary_ref_from_url(url: str | None) -> dict | None:
    """
    Turn a stored Cloudinary delivery URL back into the reference
    destroy_attachment() expects. Image/video public ids have no extension;
    raw ids keep it. Returns None for anything that is not a Cloudinary URL.
    """
    if not isinstance(url, str):
        return None
    m = _CLOUDINARY_URL_RE.match(url)
    if not m:
        return None
    kind, path = m.group(1), m.group(2)
    if kind != "raw":
        path = re.sub(r"\.[A-Za-z0-9]+$", "", path)
    return {"cloudinary_public_id": path, "type": kind if kind in ("image", "video") else "file"}


def delete_stored_file(url: str | None) -> None:
    """Best-effort removal of a replaced/unused file (e.g. the previous thread avatar)."""
    ref = cloudinary_ref_from_url(url)
    if not ref:
        return
    try:
        from services.direct_message_service import destroy_attachment
        destroy_attachment(ref)
    except Exception:  # noqa: BLE001
        pass
