"""
Retention and attachment cleanup (LRN-11, decision Q3): "Delete" is a soft
delete that is purged after 30 days together with the files it referenced, and
"Clear" removes the files of the messages it wipes.
"""

import datetime

import pytest

from tests.integration.test_learnora_chat_route import _conversation
from tests.integration.test_learnora_upload_lifecycle import storage  # noqa: F401  (fixture)

pytestmark = pytest.mark.integration

NOW = datetime.datetime.utcnow


def _with_attachment(public_id, kind="document"):
    return [
        {"role": "user", "content": "see file", "timestamp": "2024-01-01T00:00:00",
         "attachments": [{"filename": "f.pdf", "url": "https://x/" + public_id, "public_id": public_id, "type": kind}]},
        {"role": "assistant", "content": "ok", "timestamp": "2024-01-01T00:00:01", "is_complete": True},
    ]


def _archived(db_session, user, *, days_ago, public_id=None, stamped=True):
    conv = _conversation(db_session, user, messages=_with_attachment(public_id) if public_id else [], total_messages=2)
    conv.is_archived = True
    conv.archived_at = (NOW() - datetime.timedelta(days=days_ago)) if stamped else None
    return conv


def _exists(conv_id):
    from extensions import db
    from models import AIConversation

    db.session.expire_all()
    return db.session.get(AIConversation, conv_id) is not None


class TestArchiveAndClear:
    def test_delete_stamps_archived_at(self, client, db_session, make_user, auth_headers, csrf_headers):
        from extensions import db
        from models import AIConversation

        user = make_user()
        conv = _conversation(db_session, user)
        conv_id = conv.id
        db_session.commit()

        resp = client.delete(f"/student/learnora/api/conversation/{conv_id}",
                             headers={**auth_headers(user), **csrf_headers(client)})

        assert resp.status_code == 200
        db.session.expire_all()
        row = db.session.get(AIConversation, conv_id)
        assert row.is_archived is True
        assert row.archived_at is not None
        assert abs((NOW() - row.archived_at).total_seconds()) < 30

    def test_delete_keeps_the_files_until_the_purge(
        self, client, db_session, make_user, auth_headers, csrf_headers, storage
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=_with_attachment("pid-keep"), total_messages=2)
        conv_id = conv.id
        db_session.commit()

        client.delete(f"/student/learnora/api/conversation/{conv_id}",
                      headers={**auth_headers(user), **csrf_headers(client)})

        assert storage.deleted == []

    def test_clear_deletes_the_files_of_the_cleared_messages(
        self, client, db_session, make_user, auth_headers, csrf_headers, storage
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=_with_attachment("pid-clear"), total_messages=2)
        conv_id = conv.id
        db_session.commit()

        resp = client.post(f"/student/learnora/api/conversation/{conv_id}/clear",
                           headers={**auth_headers(user), **csrf_headers(client)})

        assert resp.status_code == 200
        assert storage.deleted == ["pid-clear"]

    def test_clear_succeeds_even_if_the_storage_provider_is_down(
        self, client, db_session, make_user, auth_headers, csrf_headers, monkeypatch
    ):
        import services.storage as storage_module

        def boom(*a, **k):
            raise RuntimeError("cloudinary down")

        monkeypatch.setattr(storage_module.cloudinary_storage, "delete_file", boom)
        user = make_user()
        conv = _conversation(db_session, user, messages=_with_attachment("pid-x"), total_messages=2)
        conv_id = conv.id
        db_session.commit()

        resp = client.post(f"/student/learnora/api/conversation/{conv_id}/clear",
                           headers={**auth_headers(user), **csrf_headers(client)})

        assert resp.status_code == 200


class TestPurgeJob:
    def _run(self):
        from services.jobs.maintenance_jobs import purge_archived_ai_conversations_job

        return purge_archived_ai_conversations_job()

    def test_old_archived_conversations_and_their_files_are_purged_others_untouched(
        self, app, db_session, make_user, storage
    ):
        owner, other = make_user(), make_user()
        old = _archived(db_session, owner, days_ago=45, public_id="pid-old")
        recent = _archived(db_session, owner, days_ago=5, public_id="pid-recent")
        active = _conversation(db_session, owner, messages=_with_attachment("pid-active"), total_messages=2)
        others_old = _archived(db_session, other, days_ago=60, public_id="pid-other")
        db_session.commit()
        ids = {"old": old.id, "recent": recent.id, "active": active.id, "others_old": others_old.id}

        result = self._run()

        assert result["purged"] == 2 and result["assets_deleted"] == 2 and result["assets_failed"] == 0
        assert not _exists(ids["old"]) and not _exists(ids["others_old"])
        assert _exists(ids["recent"]) and _exists(ids["active"])
        assert sorted(storage.deleted) == ["pid-old", "pid-other"]

    def test_images_are_deleted_with_the_image_resource_type(self, app, db_session, make_user, monkeypatch):
        import services.storage as storage_module

        calls = []
        monkeypatch.setattr(storage_module.cloudinary_storage, "delete_file",
                            lambda pid, rt="image": calls.append((pid, rt)) or {"success": True})
        user = make_user()
        conv = _conversation(db_session, user, messages=_with_attachment("pid-img", kind="image"), total_messages=2)
        conv.is_archived, conv.archived_at = True, NOW() - datetime.timedelta(days=40)
        db_session.commit()

        self._run()

        assert calls == [("pid-img", "image")]

    def test_a_conversation_archived_before_the_column_existed_is_stamped_not_purged(
        self, app, db_session, make_user, storage
    ):
        user = make_user()
        legacy = _archived(db_session, user, days_ago=0, public_id="pid-legacy", stamped=False)
        legacy.last_message_at = NOW() - datetime.timedelta(days=400)  # old chat, deleted just now
        db_session.commit()
        legacy_id = legacy.id

        result = self._run()

        assert result["purged"] == 0 and result["stamped"] == 1
        assert _exists(legacy_id)
        assert storage.deleted == []

    def test_a_failed_file_delete_does_not_fail_the_job_or_keep_the_row(
        self, app, db_session, make_user, monkeypatch
    ):
        import services.storage as storage_module

        monkeypatch.setattr(storage_module.cloudinary_storage, "delete_file",
                            lambda *a, **k: {"success": False})
        user = make_user()
        conv = _archived(db_session, user, days_ago=50, public_id="pid-stuck")
        db_session.commit()
        conv_id = conv.id

        result = self._run()

        assert result["purged"] == 1 and result["assets_failed"] == 1
        assert not _exists(conv_id)

    def test_second_run_finds_nothing(self, app, db_session, make_user, storage):
        user = make_user()
        _archived(db_session, user, days_ago=50, public_id="pid-once")
        db_session.commit()

        first, second = self._run(), self._run()

        assert first["purged"] == 1
        assert second["purged"] == 0 and second["assets_deleted"] == 0
        assert storage.deleted == ["pid-once"]

    def test_backlog_larger_than_a_batch_is_fully_purged(self, app, db_session, make_user, storage, monkeypatch):
        from services.jobs import maintenance_jobs

        monkeypatch.setattr(maintenance_jobs, "AI_PURGE_BATCH_SIZE", 3)
        user = make_user()
        for _ in range(7):
            _archived(db_session, user, days_ago=90)
        db_session.commit()

        assert self._run()["purged"] == 7

    def test_the_job_is_scheduled_daily(self):
        import scheduler

        assert callable(scheduler._job_ai_archive_purge)
