"""WebSocket mark_read / delete handlers (MSG-04, MSG-06)."""
import datetime

import pytest

from extensions import db
from models import Message


@pytest.fixture
def pair(db_session, make_user, make_connection):
    a, b = make_user(), make_user()
    make_connection(a, b, status="accepted")
    db_session.commit()
    return a, b


def _events(client, name):
    return [e["args"][0] for e in client.get_received() if e["name"] == name]


# ---------------------------------------------------------------- mark_read

def test_mark_read_notifies_only_the_real_sender_with_their_ids(ws_client, pair, make_message):
    a, b = pair
    m1, m2 = make_message(a, b, is_read=False), make_message(a, b, is_read=False)
    ca, cb = ws_client(a), ws_client(b)
    cb.emit("mark_read", {"message_ids": [m1.id, m2.id]})
    receipts = _events(ca, "messages_read")
    assert len(receipts) == 1
    assert sorted(receipts[0]["message_ids"]) == sorted([m1.id, m2.id])
    assert receipts[0]["reader_id"] == b.id
    db.session.expire_all()
    rows = Message.query.filter(Message.id.in_([m1.id, m2.id])).all()
    assert all(r.is_read and r.read_at is not None for r in rows)


def test_stranger_cannot_forge_read_receipts(ws_client, pair, make_user, make_message, db_session):
    a, b = pair
    stranger = make_user()
    msg = make_message(a, b, is_read=False)
    db_session.commit()
    ca, cs = ws_client(a), ws_client(stranger)
    cs.emit("mark_read", {"message_ids": [msg.id]})
    assert _events(ca, "messages_read") == []
    db.session.expire_all()
    assert Message.query.get(msg.id).is_read is False


def test_mark_read_rejects_oversized_and_malformed_payloads(ws_client, pair):
    a, b = pair
    cb = ws_client(b)
    cb.emit("mark_read", {"message_ids": list(range(1, 500))})
    errs = _events(cb, "error")
    assert errs and errs[0]["code"] == "too_many_ids"
    for bad in (None, {}, {"message_ids": "1,2"}, {"message_ids": [None, "x", True]}):
        cb.emit("mark_read", bad)
    assert _events(cb, "error") == []   # silently ignored, no crash


# ---------------------------------------------------------------- deletes

def test_delete_for_everyone_over_websocket_works(ws_client, pair, make_message, db_session):
    """Regression: used to raise TypeError (naive vs aware datetime) and do nothing."""
    a, b = pair
    msg = make_message(a, b, body="oops")
    db_session.commit()
    db.session.expire_all()   # force sent_at to be re-read from the DB as naive
    ca, cb = ws_client(a), ws_client(b)
    ca.emit("delete_message_for_everyone", {"message_id": msg.id})
    assert _events(ca, "message_deleted_for_everyone") == [{"message_id": msg.id}]
    assert _events(cb, "message_deleted_for_everyone") == [{"message_id": msg.id}]
    db.session.expire_all()
    row = Message.query.get(msg.id)
    assert row.deleted_by_sender and row.deleted_by_receiver and row.body == "[Message deleted]"


def test_delete_for_everyone_failures_are_reported(ws_client, pair, make_message, db_session):
    a, b = pair
    old = make_message(a, b, sent_at=datetime.datetime.utcnow() - datetime.timedelta(minutes=10))
    theirs = make_message(b, a)
    db_session.commit()
    ca = ws_client(a)
    ca.emit("delete_message_for_everyone", {"message_id": old.id})
    assert _events(ca, "error")[0]["code"] == "delete_window_expired"
    ca.emit("delete_message_for_everyone", {"message_id": theirs.id})
    assert _events(ca, "error")[0]["code"] == "permission_denied"
    ca.emit("delete_message_for_everyone", {"message_id": 999999})
    assert _events(ca, "error")[0]["code"] == "message_not_found"
    ca.emit("delete_message_for_everyone", {})
    assert _events(ca, "error")[0]["code"] == "invalid_message_id"


def test_delete_for_me_notifies_all_of_the_users_sessions(ws_client, pair, make_message, db_session):
    a, b = pair
    msg = make_message(a, b)
    db_session.commit()
    tab1, tab2 = ws_client(b), ws_client(b)
    tab1.emit("delete_message_for_me", {"message_id": msg.id})
    assert _events(tab2, "message_deleted_for_you") == [{"message_id": msg.id}]
    db.session.expire_all()
    assert Message.query.get(msg.id).deleted_by_receiver is True


def test_delete_for_me_by_stranger_is_denied(ws_client, pair, make_user, make_message, db_session):
    a, b = pair
    stranger = make_user()
    msg = make_message(a, b)
    db_session.commit()
    cs = ws_client(stranger)
    cs.emit("delete_message_for_me", {"message_id": msg.id})
    assert _events(cs, "error")[0]["code"] == "permission_denied"
