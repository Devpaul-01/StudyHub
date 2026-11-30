"""Scheduled sweep of message uploads that were never attached (MSG-24)."""
import datetime

import pytest

from extensions import db
from models import MessageUpload
from services.jobs import maintenance_jobs


def _upload(user, n, *, age_hours, attached=False):
    created = datetime.datetime.utcnow() - datetime.timedelta(hours=age_hours)
    return MessageUpload(
        user_id=user.id, resource_id=f"res_{n}", public_id=f"messages/{user.id}/f{n}",
        resource_type="image", url=f"https://res.cloudinary.com/demo/image/upload/f{n}.png",
        filename=f"f{n}.png", size=1, created_at=created,
        attached_at=created if attached else None)


def test_only_old_unattached_uploads_are_removed(db_session, make_user, monkeypatch):
    user = make_user()
    old_orphan = _upload(user, 1, age_hours=48)
    fresh_orphan = _upload(user, 2, age_hours=1)
    old_attached = _upload(user, 3, age_hours=48, attached=True)
    db_session.add_all([old_orphan, fresh_orphan, old_attached])
    db_session.commit()
    destroyed = []
    monkeypatch.setattr("cloudinary.uploader.destroy",
                        lambda pid, **kw: destroyed.append(pid) or {"result": "ok"})

    assert maintenance_jobs.purge_orphan_message_uploads_job() == 1

    assert destroyed == [old_orphan.public_id]
    assert {u.resource_id for u in MessageUpload.query.all()} == {"res_2", "res_3"}


def test_rows_are_kept_for_retry_when_storage_fails(db_session, make_user, monkeypatch):
    user = make_user()
    db_session.add(_upload(user, 1, age_hours=48))
    db_session.commit()

    def boom(*a, **k):
        raise RuntimeError("cloudinary down")

    monkeypatch.setattr("cloudinary.uploader.destroy", boom)
    assert maintenance_jobs.purge_orphan_message_uploads_job() == 0
    assert MessageUpload.query.count() == 1          # retried on the next run


def test_job_is_idempotent_and_treats_missing_files_as_removed(db_session, make_user, monkeypatch):
    user = make_user()
    db_session.add(_upload(user, 1, age_hours=48))
    db_session.commit()
    monkeypatch.setattr("cloudinary.uploader.destroy", lambda pid, **kw: {"result": "not found"})
    assert maintenance_jobs.purge_orphan_message_uploads_job() == 1
    assert maintenance_jobs.purge_orphan_message_uploads_job() == 0
