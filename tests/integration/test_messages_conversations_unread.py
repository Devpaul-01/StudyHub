"""Conversation list + /unread-count agree, and blocked partners stay visible (MSG-15)."""
import pytest


@pytest.fixture
def trio(db_session, make_user, make_connection):
    me, partner, blocked = make_user(), make_user(), make_user()
    make_connection(me, partner, status="accepted")
    make_connection(me, blocked, status="blocked")
    db_session.commit()
    return me, partner, blocked


def test_badge_list_total_and_count_endpoint_agree(client, trio, make_message, db_session, auth_headers):
    me, partner, blocked = trio
    make_message(partner, me, body="counts")
    make_message(partner, me, body="deleted for everyone", is_deleted=True)
    make_message(blocked, me, body="from blocked")
    db_session.commit()

    conv = client.get("/student/messages/conversations", headers=auth_headers(me)).get_json()["data"]
    count = client.get("/student/messages/unread-count", headers=auth_headers(me)).get_json()["data"]["unread_count"]
    assert conv["total_unread"] == count == 1


def test_blocked_partner_is_listed_with_block_flags_and_no_unread(client, trio, make_message, db_session, auth_headers):
    me, partner, blocked = trio
    from models import Connection
    conn = Connection.query.filter(
        ((Connection.requester_id == me.id) & (Connection.receiver_id == blocked.id))
        | ((Connection.requester_id == blocked.id) & (Connection.receiver_id == me.id))
    ).one()
    conn.blocked_by_id = me.id
    make_message(blocked, me, body="old message")
    db_session.commit()

    conv = client.get("/student/messages/conversations", headers=auth_headers(me)).get_json()["data"]
    row = next(c for c in conv["conversations"] if c["partner"]["id"] == blocked.id)
    assert row["is_blocked_by_me"] is True
    assert row["unread_count"] == 0
    assert row["last_message"]["body"] == "old message"


def test_conversation_rows_report_presence(client, trio, db_session, auth_headers, fakeredis_client):
    me, partner, _ = trio
    from services import presence_service
    presence_service.register_connection(partner.id, "sid-1", "inst-1")
    conv = client.get("/student/messages/conversations", headers=auth_headers(me)).get_json()["data"]
    row = next(c for c in conv["conversations"] if c["partner"]["id"] == partner.id)
    assert row["partner_online"] is True
