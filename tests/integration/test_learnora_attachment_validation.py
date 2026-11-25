"""
Chat attachment type and size validation (LRN-10).

Before: any extension was accepted and pushed to public storage (``.exe``,
``.svg``), and the only size limit was the global 16 MB request cap, applied
after parsing had already started.
"""

import io

import pytest

from tests.integration.test_learnora_chat_route import (  # noqa: F401  (fixture re-exported)
    _conversation,
    fake_provider_and_assistant,
)

pytestmark = pytest.mark.integration


@pytest.fixture
def storage_calls(monkeypatch):
    """Fake Cloudinary: records every upload instead of touching the network."""
    import services.storage as storage

    calls = []

    def _fake_upload(file, folder, filename, resource_type="auto"):
        calls.append({"filename": filename, "resource_type": resource_type, "bytes": len(file.read())})
        return {"success": True, "url": "https://res.example/" + filename, "public_id": filename, "error": None}

    monkeypatch.setattr(storage.cloudinary_storage, "upload_file", _fake_upload)
    return calls


def _send(client, user, conv, files, auth_headers, csrf_headers):
    data = {"conversation_id": str(conv.id), "message": "see the file"}
    data.update({f"file_{i}": (io.BytesIO(content), name) for i, (name, content) in enumerate(files)})
    headers = {**auth_headers(user), **csrf_headers(client)}
    resp = client.post(
        "/student/learnora/api/chat", data=data, headers=headers, content_type="multipart/form-data"
    )
    resp.get_data()
    return resp


class TestRejectedAttachments:
    @pytest.mark.parametrize("name, content", [
        ("evil.exe", b"MZ\x90\x00" + b"\0" * 100),
        ("x.svg", b"<svg onload=alert(1)>"),
        ("archive.zip", b"PK\x03\x04" + b"\0" * 50),
        ("noextension", b"hello"),
        ("script.sh", b"echo hi"),
    ])
    def test_unknown_types_are_rejected_and_never_stored(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage_calls, name, content,
    ):
        user = make_user()
        conv = _conversation(db_session, user)

        resp = _send(client, user, conv, [(name, content)], auth_headers, csrf_headers)

        assert resp.status_code == 400
        assert resp.get_json()["code"] == "unsupported_file_type"
        assert storage_calls == []

    @pytest.mark.parametrize("name, size", [
        ("big.py", 400_001),          # code cap 400 KB (the 400K-char text cap's byte form)
        ("big.pdf", 5_000_001),       # document cap 5 MB
        ("big.csv", 5_000_001),
    ])
    def test_oversized_files_are_rejected_before_parsing_or_upload(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage_calls, name, size,
    ):
        user = make_user()
        conv = _conversation(db_session, user)

        resp = _send(client, user, conv, [(name, b"a" * size)], auth_headers, csrf_headers)

        assert resp.status_code == 413
        assert resp.get_json()["code"] == "file_too_large"
        assert storage_calls == []

    def test_one_bad_file_rejects_the_whole_message_with_nothing_stored(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage_calls,
    ):
        user = make_user()
        conv = _conversation(db_session, user)

        resp = _send(
            client, user, conv,
            [("notes.txt", b"fine"), ("evil.exe", b"MZ")],
            auth_headers, csrf_headers,
        )

        assert resp.status_code == 400
        assert storage_calls == []


class TestAcceptedAttachments:
    @pytest.mark.parametrize("name, content, expected_resource", [
        ("notes.txt", b"plain notes", "raw"),
        ("main.py", b"print('hi')\n", "raw"),
        ("data.csv", b"a,b\n1,2\n", "raw"),
        ("page.html", b"<p>hi</p>", "raw"),
        ("lib.c", b"int main(){}", "raw"),
    ])
    def test_supported_types_still_work_and_use_the_same_category_as_parsing(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage_calls, name, content, expected_resource,
    ):
        user = make_user()
        conv = _conversation(db_session, user)

        resp = _send(client, user, conv, [(name, content)], auth_headers, csrf_headers)

        assert resp.status_code == 200
        assert [c["resource_type"] for c in storage_calls] == [expected_resource]

    def test_file_at_exactly_the_cap_is_accepted(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, storage_calls,
    ):
        user = make_user()
        conv = _conversation(db_session, user)

        resp = _send(client, user, conv, [("edge.py", b"#" * 400_000)], auth_headers, csrf_headers)

        assert resp.status_code == 200
        assert len(storage_calls) == 1


class TestStorageAndParsingAgree:
    @pytest.mark.parametrize("name", [
        "a.txt", "a.py", "a.php", "a.rb", "a.c", "a.h", "a.pdf", "a.docx", "a.png", "a.exe",
    ])
    def test_uploader_category_matches_detect_type(self, app, monkeypatch, name):
        import services.storage as storage
        from werkzeug.datastructures import FileStorage
        from routes.student.learnora import upload_user_files
        from routes.student.learnora.file_handler import FileHandler

        monkeypatch.setattr(
            storage.cloudinary_storage, "upload_file",
            lambda *a, **k: {"success": True, "url": "u", "public_id": "p", "error": None},
        )
        f = FileStorage(stream=io.BytesIO(b"x"), filename=name)

        result = upload_user_files({"f": f}, user_id=1)

        assert result[0]["type"] == FileHandler().detect_type(name)
