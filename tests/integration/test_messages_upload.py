"""Upload endpoint: allowlist, connection requirement, tracking (MSG-24)."""
import io

import pytest

from models import MessageUpload


@pytest.fixture
def uploader(monkeypatch):
    calls = []

    def fake_upload(target, **kw):
        calls.append(kw)
        n = len(calls)
        return {"secure_url": f"https://res.cloudinary.com/demo/raw/upload/f{n}.csv", "public_id": f"messages/x/f{n}"}

    monkeypatch.setattr("routes.student.messages.cloudinary.uploader.upload", fake_upload)
    return calls


@pytest.fixture
def connected(db_session, make_user, make_connection):
    a, b = make_user(), make_user()
    make_connection(a, b, status="accepted")
    db_session.commit()
    return a


def _post(client, user, auth_headers, csrf_headers, name, content=b"a,b\n1,2\n"):
    return client.post(
        "/student/messages/resources/upload",
        data={"file": (io.BytesIO(content), name)},
        content_type="multipart/form-data",
        headers={**auth_headers(user), **csrf_headers(client)},
    )


def test_allowed_file_is_uploaded_and_tracked(client, connected, uploader, auth_headers, csrf_headers):
    resp = _post(client, connected, auth_headers, csrf_headers, "data.csv")
    assert resp.status_code == 201
    body = resp.get_json()["data"]
    row = MessageUpload.query.one()
    assert row.user_id == connected.id and row.public_id == body["cloudinary_public_id"]
    assert row.resource_id == body["id"] and row.attached_at is None and row.resource_type == "file"


@pytest.mark.parametrize("name", ["page.html", "logo.svg", "run.exe", "script.js", "archive.zip", "noextension"])
def test_unlisted_extensions_are_refused(client, connected, uploader, auth_headers, csrf_headers, name):
    assert _post(client, connected, auth_headers, csrf_headers, name).status_code == 400
    assert uploader == [] and MessageUpload.query.count() == 0


def test_users_without_any_connection_cannot_upload(client, make_user, uploader, auth_headers, csrf_headers, db_session):
    loner = make_user()
    db_session.commit()
    assert _post(client, loner, auth_headers, csrf_headers, "data.csv").status_code == 403
    assert uploader == []


def test_oversized_declared_length_is_rejected_before_reading(client, connected, uploader, auth_headers, csrf_headers):
    resp = client.post(
        "/student/messages/resources/upload",
        data={"file": (io.BytesIO(b"x"), "data.csv")},
        content_type="multipart/form-data",
        headers={**auth_headers(connected), **csrf_headers(client)},
        environ_overrides={"CONTENT_LENGTH": str(60 * 1024 * 1024)},
    )
    assert resp.status_code in (413, 400)
    assert uploader == []
