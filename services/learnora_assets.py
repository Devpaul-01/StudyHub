"""
Cloudinary assets referenced by Learnora messages (audit LRN-11).

Shared by the chat routes (clear / undone turns) and the retention purge job.
Everything here is best-effort: asset deletion must never fail a request or a
job, because the database row is the source of truth and a leftover file is
only storage cost.
"""

import logging

logger = logging.getLogger(__name__)


def resource_type_for(attachment_type):
    return "image" if attachment_type == "image" else "raw"


def attachments_in(messages):
    """Every stored attachment dict (with a public_id) across a message list."""
    found = []
    for message in messages or []:
        if not isinstance(message, dict):
            continue
        for att in message.get("attachments") or []:
            if isinstance(att, dict) and att.get("public_id"):
                found.append(att)
    return found


def delete_assets(attachments):
    """
    Delete uploaded assets by public_id; one retry each. Never raises.
    Returns ``(deleted, failed)`` counts.
    """
    from services.storage import cloudinary_storage

    deleted = failed = 0
    for att in attachments or []:
        public_id = att.get("public_id") if isinstance(att, dict) else None
        if not public_id:
            continue
        ok = False
        for _attempt in range(2):
            try:
                if cloudinary_storage.delete_file(public_id, resource_type_for(att.get("type"))).get("success"):
                    ok = True
                    break
            except Exception:
                logger.warning("[LEARNORA_ASSETS] delete raised for %s", public_id, exc_info=True)
        if ok:
            deleted += 1
        else:
            failed += 1
            logger.warning("[LEARNORA_ASSETS] could not delete asset %s", public_id)
    return deleted, failed
