"""
Attachment upload outcome and orphan cleanup (LRN-11, upload half).

Before: the route waited at most 30 s for the upload thread and then carried
on with whatever had finished, so a slow or failed upload silently produced a
message WITHOUT attachment metadata while the files kept uploading and ended
up referenced nowhere.
"""

import io
import threading
import time

import pytest

from tests.integration.test_learnora_chat_route import (  # noqa: F401  (fixture re-exported)
    _FakeAssistant,
    _PRIOR_EXCHANGE,
    _conversation,
    _load_conversation_raw,
    _load_quota_raw,
    fake_provider_and_assistant,
)

pytestmark = pytest.mark.integration


class _FakeStorage:
    def __init__(self):
        self.uploaded = []
        self.deleted = []
        self.fail_names = set()
        self.gate = None  # threading.Event: block uploads until set

    def upload_file(self, file, folder, filename, resource_type="auto"):
        if self.gate is not None:
            self.gate.wait(timeout=5)
        file.read()
        original = getattr(file, "filename", "") or ""
        if any(n in original for n in self.fail_names):
            return {"success": False, "url": None, "error": "boom"}
        self.uploaded.append(filename)
        return {"success": True, "url": "https://res.example/" + filename, "public_id": "pid-" + filename, "error": None}

    def delete_file(self, public_id, resource_type="image"):
        self.deleted.append(public_id)
        return {"success": True, "error": None}


@pytest.fixture
def storage(monkeypatch):
    import services.storage as storage_module

    fake = _FakeStorage()
    monkeypatch.setattr(storage_module.cloudinary_storage, "upload_file", fake.upload_file)
    monkeypatch.setattr(storage_module.cloudinary_storage, "delete_file", fake.delete_file)
    return fake


def _post(client, user, conv, files, auth_headers, csrf_headers):
    data = {"conversation_id": str(conv.id), "message": "see files"}
    data.update({f"file_{i}": (io.BytesIO(content), name) for i, (name, content) in enumerate(files)})
    headers = {**auth_headers(user), **csrf_headers(client)}
    resp = client.post(
        "/student/learnora/api/chat", data=data, headers=headers, content_type="multipart/form-data"
    )
    resp.get_data()
    return resp


def _wait_until(predicate, seconds=3):
    deadline = time.time() + seconds
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.02)
    return predicate()


class TestUploadOutcome:
    def test_timeout_is_an_explicit_error_and_nothing_is_stored_or_charged(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage, monkeypatch,
    ):
        import routes.student.learnora as learnora_module

        monkeypatch.setattr(learnora_module, "UPLOAD_WAIT_SECONDS", 0.05)
        storage.gate = threading.Event()
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)
        conv_id = conv.id

        resp = _post(client, user, conv, [("a.txt", b"hello")], auth_headers, csrf_headers)

        assert resp.status_code == 504
        assert resp.get_json()["code"] == "upload_timeout"
        row = _load_conversation_raw(conv_id)
        assert len(row["messages"]) == 2 and row["total_messages"] == 2  # no user turn staged
        assert (_load_quota_raw(user.id) or {}).get("daily_messages_used", 0) == 0

        # The slow upload finishes later: it must be cleaned up, not orphaned.
        storage.gate.set()
        assert _wait_until(lambda: storage.deleted == ["pid-" + storage.uploaded[0]] if storage.uploaded else False)

    def test_partial_upload_failure_is_an_error_and_successful_files_are_removed(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage,
    ):
        storage.fail_names = {"bad"}
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)
        conv_id = conv.id

        resp = _post(
            client, user, conv,
            [("good.txt", b"fine"), ("bad.txt", b"nope")],
            auth_headers, csrf_headers,
        )

        assert resp.status_code == 502
        assert resp.get_json()["code"] == "upload_failed"
        assert len(_load_conversation_raw(conv_id)["messages"]) == 2
        assert _wait_until(lambda: len(storage.deleted) == 1)
        assert storage.deleted[0].startswith("pid-")

    def test_successful_upload_is_stored_with_metadata_and_nothing_is_deleted(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage,
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)
        conv_id = conv.id

        resp = _post(client, user, conv, [("notes.txt", b"hello")], auth_headers, csrf_headers)

        assert resp.status_code == 200
        user_turn = _load_conversation_raw(conv_id)["messages"][2]
        assert user_turn["role"] == "user"
        assert len(user_turn["attachments"]) == 1
        assert user_turn["attachments"][0]["public_id"].startswith("pid-")
        time.sleep(0.1)
        assert storage.deleted == []

    def test_no_attachments_means_no_upload_thread_and_no_error(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage,
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)

        resp = _post(client, user, conv, [], auth_headers, csrf_headers)

        assert resp.status_code == 200
        assert storage.uploaded == []


class TestOrphanCleanup:
    def test_request_abandoned_because_no_provider_deletes_its_uploads(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage, monkeypatch,
    ):
        monkeypatch.setattr(
            fake_provider_and_assistant.provider_manager, "get_working_provider",
            lambda needs_vision=False: None,
        )
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)

        resp = _post(client, user, conv, [("notes.txt", b"hello")], auth_headers, csrf_headers)

        assert resp.status_code == 503
        assert _wait_until(lambda: len(storage.deleted) == 1)

    def test_failed_turn_that_is_undone_deletes_the_attachments_it_uploaded(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage, monkeypatch,
    ):
        import json as _json

        class _FailingAssistant(_FakeAssistant):
            def stream_response(self, messages, has_images=False):
                yield f"data: {_json.dumps({'error': 'down', 'timeout': True})}\n\n"

        monkeypatch.setattr(fake_provider_and_assistant, "StudyAssistant", _FailingAssistant)
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)
        conv_id = conv.id

        resp = _post(client, user, conv, [("notes.txt", b"hello")], auth_headers, csrf_headers)

        assert resp.status_code == 200  # the stream itself opened fine
        assert len(_load_conversation_raw(conv_id)["messages"]) == 2  # user turn undone
        assert len(storage.deleted) == 1 and storage.deleted[0].startswith("pid-")


class TestAttachmentContextIsStored:
    """LRN-12: the extracted text is kept with the turn, bounded, and never exposed by the API."""

    def test_text_of_an_attached_file_is_stored_bounded_and_hidden_from_the_api(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage,
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)
        conv_id = conv.id
        big = ("PAGE-ONE " * 1000).encode()

        _post(client, user, conv, [("notes.txt", big)], auth_headers, csrf_headers)

        stored_user = _load_conversation_raw(conv_id)["messages"][2]
        (entry,) = stored_user["context_files"]
        assert entry["filename"] == "notes.txt"
        assert entry["text"].startswith("PAGE-ONE")
        assert len(entry["text"]) <= 3000

        listed = client.get(
            f"/student/learnora/api/conversations/{conv_id}", headers=auth_headers(user)
        ).get_json()["data"]["messages"]
        assert all("context_files" not in m for m in listed)

    def test_a_message_without_files_stores_no_context_files(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage,
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=list(_PRIOR_EXCHANGE), total_messages=2)
        conv_id = conv.id

        _post(client, user, conv, [], auth_headers, csrf_headers)

        assert "context_files" not in _load_conversation_raw(conv_id)["messages"][2]
