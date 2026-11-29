"""sync_state (MSG-18) and the single unread definition (MSG-15)."""
import datetime

import pytest

from services import direct_message_service as dms


@pytest.fixture
def trio(db_session, make_user, make_connection):
    me, partner, blocked = make_user(), make_user(), make_user()
    make_connection(me, partner, status="accepted")
    make_connection(me, blocked, status="blocked")
    db_session.commit()
    return me, partner, blocked


def _events(client, name):
    return [e["args"][0] for e in client.get_received() if e["name"] == name]


def _ts(minutes):
    return datetime.datetime(2026, 1, 1, 12, 0, 0) + datetime.timedelta(minutes=minutes)


def test_sync_returns_only_incoming_direct_messages_in_the_shared_shape(ws_client, trio, make_message, db_session):
    me, partner, _ = trio
    make_message(partner, me, body="while away", sent_at=_ts(5))
    make_message(me, partner, body="mine", sent_at=_ts(6))                    # outgoing: not synced
    make_message(partner, me, body="old", sent_at=_ts(-5))                    # before cursor
    gone = make_message(partner, me, body="gone", sent_at=_ts(7))
    gone.deleted_by_receiver = True
    db_session.commit()

    c = ws_client(me)
    c.emit("sync_state", {"last_sync": "2026-01-01T12:00:00Z"})
    reply = _events(c, "sync_complete")[0]
    assert [m["body"] for m in reply["messages"]] == ["while away"]
    m = reply["messages"][0]
    assert m["from_me"] is False and m["receiver_id"] == me.id and m["sent_at"].endswith("Z")
    assert "text_content" not in m and "type" not in m
    assert reply["has_more"] is False


def test_sync_pages_with_a_stable_cursor_even_for_identical_timestamps(ws_client, trio, make_message, db_session, app):
    me, partner, _ = trio
    for i in range(7):
        make_message(partner, me, body=f"m{i}", sent_at=_ts(5))               # same timestamp
    db_session.commit()
    import services.websocket_messages as wm
    old = wm.SYNC_PAGE_SIZE
    wm.SYNC_PAGE_SIZE = 3
    try:
        c = ws_client(me)
        seen, cursor = [], {"last_sync": "2026-01-01T12:00:00Z"}
        for _ in range(5):
            c.emit("sync_state", cursor)
            reply = _events(c, "sync_complete")[0]
            seen += [m["body"] for m in reply["messages"]]
            if not reply["has_more"]:
                break
            cursor = reply["next_cursor"]
        assert seen == [f"m{i}" for i in range(7)]
    finally:
        wm.SYNC_PAGE_SIZE = old


def test_sync_without_cursor_or_with_garbage(ws_client, trio):
    me, _, _ = trio
    c = ws_client(me)
    c.emit("sync_state", {})
    assert _events(c, "sync_complete")[0]["messages"] == []
    c.emit("sync_state", {"last_sync": "garbage"})
    assert _events(c, "error")[0]["code"] == "invalid_last_sync"


def test_one_unread_definition_everywhere(ws_client, trio, make_message, db_session, client, auth_headers):
    me, partner, blocked = trio
    make_message(partner, me, body="counts")
    make_message(partner, me, body="deleted for everyone", is_deleted=True)
    gone = make_message(partner, me, body="deleted for me")
    gone.deleted_by_receiver = True
    make_message(blocked, me, body="from a blocked partner")
    make_message(partner, me, body="read", is_read=True)
    db_session.commit()

    assert dms.count_unread(me.id) == 1
    c = ws_client(me)
    c.emit("request_unread_count", {})
    assert _events(c, "unread_count") == [{"count": 1}]
