"""Assignment due dates arrive as ISO 8601; a trailing Z (what browsers produce) must not crash."""
from datetime import datetime, timedelta


def _future(days=3, z=False):
    d = datetime.utcnow() + timedelta(days=days)
    return d.replace(microsecond=0).isoformat() + ("Z" if z else "")


def test_create_accepts_naive_utc_due_date(client, make_user, make_student_profile, auth_headers, csrf_headers):
    user = make_user()
    make_student_profile(user)
    resp = client.post("/student/assignments", json={"title": "Set 5", "due_date": _future()}, headers={**auth_headers(user), **csrf_headers(client)})
    assert resp.status_code == 201


def test_create_accepts_zulu_due_date(client, make_user, make_student_profile, auth_headers, csrf_headers):
    user = make_user()
    make_student_profile(user)
    resp = client.post("/student/assignments", json={"title": "Set 5", "due_date": _future(z=True)}, headers={**auth_headers(user), **csrf_headers(client)})
    assert resp.status_code == 201, resp.get_json()


def test_create_rejects_a_past_zulu_due_date(client, make_user, make_student_profile, auth_headers, csrf_headers):
    user = make_user()
    make_student_profile(user)
    resp = client.post("/student/assignments", json={"title": "Set 5", "due_date": _future(days=-1, z=True)}, headers={**auth_headers(user), **csrf_headers(client)})
    assert resp.status_code == 400
    assert "future" in resp.get_json()["message"].lower()


def test_update_accepts_zulu_due_date(client, make_user, make_student_profile, auth_headers, csrf_headers):
    user = make_user()
    make_student_profile(user)
    created = client.post("/student/assignments", json={"title": "Set 5", "due_date": _future()}, headers={**auth_headers(user), **csrf_headers(client)}).get_json()["data"]
    resp = client.put(f"/student/assignments/{created['id']}", json={"due_date": _future(days=5, z=True)}, headers={**auth_headers(user), **csrf_headers(client)})
    assert resp.status_code == 200, resp.get_json()
