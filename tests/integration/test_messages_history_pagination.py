"""MSG-01: history returns the newest window and pages backwards by cursor."""
import datetime

import pytest


@pytest.fixture
def conversation(db_session, make_user, make_connection, make_message):
    a, b = make_user(), make_user()
    make_connection(a, b, status="accepted")
    base = datetime.datetime.utcnow() - datetime.timedelta(hours=3)
    ids = [
        make_message(a, b, body=f"m{i}", sent_at=base + datetime.timedelta(minutes=i)).id
        for i in range(120)
    ]
    db_session.commit()
    return a, b, ids


def _get(client, headers, partner_id, **params):
    r = client.get(f"/student/messages/conversation/{partner_id}", headers=headers, query_string=params)
    assert r.status_code == 200, r.get_json()
    return r.get_json()["data"]


def test_default_call_returns_newest_window_in_chronological_order(client, conversation, auth_headers):
    a, b, ids = conversation
    data = _get(client, auth_headers(a), b.id)
    got = [m["id"] for m in data["messages"]]
    assert got == ids[-50:]
    assert data["pagination"]["has_more"] is True
    assert data["pagination"]["next_before_id"] == ids[-50]


def test_before_id_pages_backwards_without_gaps_or_overlap(client, conversation, auth_headers):
    a, b, ids = conversation
    h = auth_headers(a)
    first = _get(client, h, b.id)
    second = _get(client, h, b.id, before_id=first["pagination"]["next_before_id"])
    third = _get(client, h, b.id, before_id=second["pagination"]["next_before_id"])
    assert [m["id"] for m in second["messages"]] == ids[-100:-50]
    assert [m["id"] for m in third["messages"]] == ids[:20]
    assert third["pagination"]["has_more"] is False
    assert third["pagination"]["next_before_id"] is None


def test_limit_is_clamped_and_legacy_per_page_alias_works(client, conversation, auth_headers):
    a, b, ids = conversation
    h = auth_headers(a)
    assert len(_get(client, h, b.id, limit=1000)["messages"]) == 100
    assert len(_get(client, h, b.id, per_page=10)["messages"]) == 10
    assert len(_get(client, h, b.id, limit=-5)["messages"]) == 1


def test_invalid_since_is_rejected(client, conversation, auth_headers):
    a, b, _ = conversation
    r = client.get(f"/student/messages/conversation/{b.id}", headers=auth_headers(a), query_string={"since": "garbage"})
    assert r.status_code == 422


def test_loading_history_does_not_mark_messages_read(client, conversation, auth_headers):
    """MSG-02: GET must not flip is_read, even for messages outside the window."""
    from models import Message

    a, b, _ = conversation
    _get(client, auth_headers(b), a.id)  # b is the receiver of every message
    assert Message.query.filter_by(receiver_id=b.id, is_read=False).count() == 120
