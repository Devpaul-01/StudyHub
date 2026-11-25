"""WebSocket send_message: validation, shape and failure reporting."""
import pytest

from models import Message


@pytest.fixture
def pair(db_session, make_user, make_connection):
    a, b = make_user(), make_user()
    make_connection(a, b, status="accepted")
    db_session.commit()
    return a, b


def _events(client, name):
    return [e["args"][0] for e in client.get_received() if e["name"] == name]


def test_send_delivers_serialised_message_to_both_sides(ws_client, pair):
    a, b = pair
    ca, cb = ws_client(a), ws_client(b)
    ca.emit("send_message", {"receiver_id": b.id, "body": "Tom & Jerry <3 a < b", "client_temp_id": "tmp_1"})

    new = _events(cb, "new_message")[0]
    sent = _events(ca, "message_sent")[0]
    assert new["body"] == sent["body"] == "Tom & Jerry <3 a < b"   # stored as typed
    assert new["from_me"] is False and sent["from_me"] is True
    assert new["sent_at"].endswith("Z")
    assert sent["client_temp_id"] == "tmp_1"
    assert Message.query.filter_by(sender_id=a.id).one().body == "Tom & Jerry <3 a < b"


@pytest.mark.parametrize("resources", [
    [{"type": "image", "url": 'x" onerror="alert(1)', "filename": "a"}],
    [{"type": "file", "url": "javascript:alert(1)"}],
    "not-a-list",
])
def test_hostile_resources_are_rejected_and_not_stored(ws_client, pair, resources):
    a, b = pair
    ca, cb = ws_client(a), ws_client(b)
    ca.emit("send_message", {"receiver_id": b.id, "body": "x", "resources": resources, "client_temp_id": "tmp_2"})
    err = _events(ca, "message_error")
    assert err and err[0]["client_temp_id"] == "tmp_2"
    assert not _events(cb, "new_message")
    assert Message.query.filter_by(sender_id=a.id).count() == 0


def test_hostile_client_temp_id_is_rejected(ws_client, pair):
    a, b = pair
    ca, cb = ws_client(a), ws_client(b)
    ca.emit("send_message", {"receiver_id": b.id, "body": "x", "client_temp_id": 't" onmouseover="alert(3)'})
    assert _events(ca, "message_error")
    assert Message.query.filter_by(sender_id=a.id).count() == 0


def test_valid_cloudinary_resource_is_stored_and_forwarded(ws_client, pair):
    a, b = pair
    res = {"id": "r1", "type": "image", "filename": "a.png", "size": 5,
           "url": "https://res.cloudinary.com/demo/image/upload/a.png"}
    ca, cb = ws_client(a), ws_client(b)
    ca.emit("send_message", {"receiver_id": b.id, "body": "", "resources": [res], "client_temp_id": "tmp_3"})
    assert _events(cb, "new_message")[0]["resources"] == [res]


@pytest.mark.parametrize("payload,code", [
    ({"body": "hi"}, "invalid_receiver"),
    ({"receiver_id": True, "body": "hi"}, "invalid_receiver"),
    ({"receiver_id": 999999, "body": "hi"}, "not_connected"),
    ({"receiver_id": "SELF", "body": "hi"}, "invalid_receiver"),
    ({"receiver_id": "PEER", "body": "   "}, "empty_message"),
    ({"receiver_id": "PEER", "body": "x" * 5001}, "invalid_message"),
])
def test_send_failures_report_a_code(ws_client, pair, payload, code):
    a, b = pair
    payload = dict(payload)
    if payload.get("receiver_id") == "SELF":
        payload["receiver_id"] = a.id
    if payload.get("receiver_id") == "PEER":
        payload["receiver_id"] = b.id
    ca = ws_client(a)
    ca.emit("send_message", {**payload, "client_temp_id": "tmp_4"})
    err = _events(ca, "message_error")
    assert err and err[0]["code"] == code and err[0]["client_temp_id"] == "tmp_4"


def test_send_without_payload_does_not_crash(ws_client, pair):
    a, _ = pair
    ca = ws_client(a)
    ca.emit("send_message")
    assert _events(ca, "message_error")
