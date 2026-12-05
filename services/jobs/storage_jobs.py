"""
services/jobs/storage_jobs.py

delete_storage_assets_job: removes files from Cloudinary after the post/comment
that referenced them has been deleted. Enqueued (after the DB commit) by
services.post_service.enqueue_asset_cleanup; if Redis is unavailable that
helper runs this body inline instead.

Takes plain values only (a list of {"public_id", "resource_type"} dicts),
per services/jobs/__init__.py. Idempotent: deleting an asset that is already
gone counts as success, so a retry after a partial failure is safe. Raises if
any asset could not be deleted so RQ's Retry policy (STORAGE_CLEANUP_RETRY)
engages.
"""
import logging

logger = logging.getLogger(__name__)


def delete_storage_assets_job(assets):
    from services.storage import cloudinary_storage

    failures = []
    for asset in assets or []:
        public_id = asset.get("public_id")
        resource_type = asset.get("resource_type", "image")
        if not public_id:
            continue
        result = cloudinary_storage.delete_file(public_id, resource_type)
        if not result.get("success"):
            error = (result.get("error") or "").lower()
            # Cloudinary answers "not found" for an asset that no longer exists
            if result.get("error") is None or "not found" in error:
                continue
            failures.append((public_id, result.get("error")))
    if failures:
        logger.error("[STORAGE_CLEANUP_FAILED] %d asset(s): %s", len(failures), failures[:5])
        raise RuntimeError(f"{len(failures)} asset(s) could not be deleted")
    logger.info("[STORAGE_CLEANUP_OK] deleted %d asset(s)", len(assets or []))
    return len(assets or [])
