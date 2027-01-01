"""Homework attachments go through the same URL rules as posts, comments and messages."""
import datetime

import pytest

from models import Assignment

GOOD = {"url": "https://res.cloudinary.com/demo/raw/upload/notes.pdf", "type": "document"}
BAD = [
    "not-a-list",
    [{"url": "javascript:alert(1)", "type": "link"}],
    [{"url": "http://evil.example/x.pdf", "type": "document"}],
    [{"type": "document"}],
]


def _due():
    return (datetime.datetime.utcnow() + datetime.timedelta(days=3)).isoformat()


@pytest.fixture
def student(make_user, auth_headers, csrf_headers, client, db_session):
    user = make_user()
    db_session.commit()
    return {**auth_headers(user), **csrf_headers(client)}


def _create(client, headers, resources):
    return client.post("/student/assignments", headers=headers,
                       json={"title": "Set 1", "due_date": _due(), "resources": resources})


@pytest.mark.parametrize("resources", BAD)
def test_create_rejects_unusable_attachments(client, student, db_session, resources):
    assert _create(client, student, resources).status_code == 400
    assert Assignment.query.count() == 0


@pytest.mark.parametrize("resources", BAD)
def test_update_rejects_unusable_attachments(client, student, db_session, resources):
    assert _create(client, student, [GOOD]).status_code in (200, 201)
    assignment = Assignment.query.one()
    res = client.put(f"/student/assignments/{assignment.id}", headers=student, json={"resources": resources})
    assert res.status_code == 400
    db_session.expire_all()
    assert [r["url"] for r in Assignment.query.one().resources] == [GOOD["url"]]
