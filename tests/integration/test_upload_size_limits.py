"""Attachment routes honour their own size limit, not the 16 MB default."""
import io

import pytest

MB = 1024 * 1024


@pytest.fixture
def setup(app, client, make_user, make_thread, make_thread_member, auth_headers, csrf_headers, db_session, monkeypatch):
    monkeypatch.setitem(app.config, "MAX_CONTENT_LENGTH", 16 * MB)
    user = make_user()
    thread = make_thread(user)
    make_thread_member(thread, user, role="creator")
    db_session.commit()
    return thread, {**auth_headers(user), **csrf_headers(client)}


def _post(client, url, headers, size, name="notes.exe"):
    return client.post(url, headers=headers, content_type="multipart/form-data",
                       data={"file": (io.BytesIO(b"x" * size), name)})


def _urls(thread):
    return [(f"/student/threads/{thread.id}/messages/upload", 25), ("/student/messages/resources/upload", 50)]


def test_a_file_between_the_default_and_the_route_limit_reaches_the_route(client, setup):
    thread, headers = setup
    for url, _ in _urls(thread):
        # The route's own refusal (bad type, or no connections yet) proves the size check let it through.
        res = _post(client, url, headers, 20 * MB)
        assert res.status_code in (400, 403), (url, res.status_code, res.get_data(as_text=True))


def test_a_file_over_the_route_limit_is_413_with_a_reason(client, setup):
    thread, headers = setup
    for url, limit in _urls(thread):
        res = _post(client, url, headers, limit * MB + MB)
        assert res.status_code == 413
        assert f"maximum {limit} MB" in res.get_json()["message"]
