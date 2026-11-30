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


def _upload(db_session, user, n=1, **kw):
    from models import MessageUpload
    row = MessageUpload(
        user_id=user.id, resource_id=f"res_{user.id}_{n}", public_id=f"messages/{user.id}/f{n}",
        resource_type=kw.get("resource_type", "image"),
        url=f"https://res.cloudinary.com/demo/image/upload/f{n}.png",
        filename=f"f{n}.png", size=5)
    db_session.add(row)
    db_session.commit()
    return row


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


def test_own_upload_is_attached_from_the_server_record_and_marked_attached(ws_client, pair, db_session):
    a, b = pair
    up = _upload(db_session, a)
    ca, cb = ws_client(a), ws_client(b)
    # the client may send anything for url/type/filename: the record wins
    ca.emit("send_message", {"receiver_id": b.id, "body": "", "client_temp_id": "tmp_3", "resources": [
        {"type": "video", "url": "https://res.cloudinary.com/demo/video/upload/evil.mp4",
         "filename": "lie.exe", "cloudinary_public_id": up.public_id}]})
    got = _events(cb, "new_message")[0]["resources"]
    assert got == [{"id": up.resource_id, "type": "image", "filename": "f1.png", "size": 5,
                    "url": up.url, "cloudinary_public_id": up.public_id}]
    db_session.refresh(up)
    assert up.attached_at is not None


@pytest.mark.parametrize("make_item", [
    lambda up, other: {"type": "image", "url": up.url},                                   # no public id
    lambda up, other: {"type": "image", "url": other.url, "cloudinary_public_id": other.public_id},  # someone else's file
    lambda up, other: {"type": "image", "url": up.url, "cloudinary_public_id": "messages/1/ghost"},  # unknown
])
def test_attachments_must_be_the_senders_own_uploads(ws_client, pair, db_session, make_item):
    a, b = pair
    mine, theirs = _upload(db_session, a), _upload(db_session, b, n=2)
    ca = ws_client(a)
    ca.emit("send_message", {"receiver_id": b.id, "body": "x", "client_temp_id": "tmp_5",
                             "resources": [make_item(mine, theirs)]})
    assert _events(ca, "message_error")[0]["code"] == "invalid_attachment"
    assert Message.query.filter_by(sender_id=a.id).count() == 0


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


def test_retry_with_same_client_temp_id_is_idempotent(ws_client, pair):
    """MSG-07: a retried send must not create a duplicate message."""
    a, b = pair
    ca, cb = ws_client(a), ws_client(b)
    for _ in range(3):
        ca.emit("send_message", {"receiver_id": b.id, "body": "once", "client_temp_id": "temp_dup"})
    acks = _events(ca, "message_sent")
    assert len(acks) == 3 and len({a["id"] for a in acks}) == 1
    assert Message.query.filter_by(sender_id=a.id, client_temp_id="temp_dup").count() == 1
    assert len(_events(cb, "new_message")) == 1      # receiver is not spammed by retries


def test_same_temp_id_from_different_senders_is_allowed(ws_client, pair):
    a, b = pair
    ca, cb = ws_client(a), ws_client(b)
    ca.emit("send_message", {"receiver_id": b.id, "body": "x", "client_temp_id": "shared"})
    cb.emit("send_message", {"receiver_id": a.id, "body": "y", "client_temp_id": "shared"})
    assert Message.query.filter_by(client_temp_id="shared").count() == 2


def test_unique_index_blocks_a_raced_duplicate_insert(pair, db_session):
    from sqlalchemy.exc import IntegrityError
    a, b = pair
    db_session.add(Message(sender_id=a.id, receiver_id=b.id, body="1", client_temp_id="r"))
    db_session.commit()
    db_session.add(Message(sender_id=a.id, receiver_id=b.id, body="2", client_temp_id="r"))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_ack_reaches_every_session_of_the_sender(ws_client, pair):
    """MSG-20: a second tab/device must learn about the message too."""
    a, b = pair
    tab1, tab2 = ws_client(a), ws_client(a)
    tab1.emit("send_message", {"receiver_id": b.id, "body": "hello", "client_temp_id": "tmp_tabs"})
    assert _events(tab1, "message_sent")[0]["client_temp_id"] == "tmp_tabs"
    other = _events(tab2, "message_sent")
    assert other and other[0]["body"] == "hello" and other[0]["from_me"] is True
