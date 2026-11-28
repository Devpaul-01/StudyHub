"""Per-user rate limits on DM socket events (MSG-09)."""
import pytest

from models import Message


@pytest.fixture
def pair(db_session, make_user, make_connection):
    a, b = make_user(), make_user()
    make_connection(a, b, status="accepted")
    db_session.commit()
    return a, b


@pytest.fixture
def tiny_limits(app):
    app.config["DM_WS_RATE_LIMITS"] = {"send_message": (3, 60), "typing": (2, 60), "mark_read": (2, 60)}
    yield
    app.config.pop("DM_WS_RATE_LIMITS", None)


def _events(client, name):
    return [e["args"][0] for e in client.get_received() if e["name"] == name]


def test_send_message_is_rate_limited_per_user(ws_client, pair, tiny_limits):
    a, b = pair
    ca = ws_client(a)
    for i in range(5):
        ca.emit("send_message", {"receiver_id": b.id, "body": f"m{i}", "client_temp_id": f"t{i}"})
    errors = _events(ca, "message_error")
    assert [e["client_temp_id"] for e in errors] == ["t3", "t4"]
    assert all(e["code"] == "rate_limited" for e in errors)
    assert Message.query.filter_by(sender_id=a.id).count() == 3


def test_budget_is_per_user_not_global(ws_client, pair, tiny_limits):
    a, b = pair
    ca, cb = ws_client(a), ws_client(b)
    for i in range(3):
        ca.emit("send_message", {"receiver_id": b.id, "body": "x", "client_temp_id": f"a{i}"})
    cb.emit("send_message", {"receiver_id": a.id, "body": "y", "client_temp_id": "b0"})
    assert _events(cb, "message_error") == []


def test_typing_over_limit_is_dropped_silently(ws_client, pair, tiny_limits):
    a, b = pair
    ca, cb = ws_client(a), ws_client(b)
    for _ in range(5):
        ca.emit("typing", {"receiver_id": b.id, "is_typing": True})
    assert len(_events(cb, "typing_started")) == 2
    assert _events(ca, "error") == []


def test_mark_read_over_limit_reports_rate_limited(ws_client, pair, tiny_limits):
    a, b = pair
    cb = ws_client(b)
    for _ in range(3):
        cb.emit("mark_read", {"message_ids": [1]})
    errs = _events(cb, "error")
    assert errs and errs[0]["code"] == "rate_limited" and errs[0]["event"] == "mark_read"


def test_socket_server_caps_inbound_packet_size(ws_manager):
    assert ws_manager.socketio.server.eio.max_http_buffer_size == 100_000
