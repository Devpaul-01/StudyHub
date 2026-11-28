"""Reactions and typing indicators are limited to conversation participants (MSG-05, MSG-08)."""
import pytest

from extensions import db
from models import MessageReaction


@pytest.fixture
def chat(db_session, make_user, make_connection, make_message):
    a, b, stranger = make_user(), make_user(), make_user()
    make_connection(a, b, status="accepted")
    msg = make_message(a, b, body="private")
    db_session.commit()
    return a, b, stranger, msg


def _events(client, name):
    return [e["args"][0] for e in client.get_received() if e["name"] == name]


def test_participant_can_react_and_both_sides_are_notified(ws_client, chat):
    a, b, _, msg = chat
    ca, cb = ws_client(a), ws_client(b)
    cb.emit("add_message_reaction", {"message_id": msg.id, "emoji": "love"})
    for c in (ca, cb):
        ev = _events(c, "reaction_added")[0]
        assert ev["reactions"]["love"]["count"] == 1 and ev["reactions"]["love"]["users"] == [b.id]


def test_stranger_cannot_react_or_learn_reactors(ws_client, chat):
    a, b, stranger, msg = chat
    ca, cs = ws_client(a), ws_client(stranger)
    cs.emit("add_message_reaction", {"message_id": msg.id, "emoji": "love"})
    err = _events(cs, "error")
    assert err and err[0]["code"] == "message_not_found"       # same as non-existent: no probing
    assert _events(ca, "reaction_added") == []
    assert MessageReaction.query.filter_by(message_id=msg.id).count() == 0


def test_unknown_reaction_is_rejected_not_coerced(ws_client, chat):
    a, b, _, msg = chat
    cb = ws_client(b)
    cb.emit("add_message_reaction", {"message_id": msg.id, "emoji": "heart"})
    assert _events(cb, "error")[0]["code"] == "invalid_reaction"
    assert MessageReaction.query.filter_by(message_id=msg.id).count() == 0


def test_reacting_again_replaces_and_remove_works(ws_client, chat):
    a, b, _, msg = chat
    cb = ws_client(b)
    cb.emit("add_message_reaction", {"message_id": msg.id, "emoji": "love"})
    cb.emit("add_message_reaction", {"message_id": msg.id, "emoji": "fire"})
    db.session.expire_all()
    rows = MessageReaction.query.filter_by(message_id=msg.id).all()
    assert [r.reaction_type for r in rows] == ["fire"]
    cb.get_received()
    cb.emit("remove_message_reaction", {"message_id": msg.id})
    assert _events(cb, "reaction_removed")[0]["reactions"] == {}


def test_no_reactions_on_messages_deleted_for_me_or_after_disconnect(ws_client, chat, db_session):
    from models import Connection
    a, b, _, msg = chat
    msg.deleted_by_receiver = True
    db_session.commit()
    cb = ws_client(b)
    cb.emit("add_message_reaction", {"message_id": msg.id, "emoji": "love"})
    assert _events(cb, "error")[0]["code"] == "message_not_found"

    msg.deleted_by_receiver = False
    for conn in Connection.query.all():
        conn.status = "blocked"
    db_session.commit()
    cb.emit("add_message_reaction", {"message_id": msg.id, "emoji": "love"})
    assert _events(cb, "error")[0]["code"] == "not_connected"


def test_typing_only_reaches_connected_users(ws_client, chat):
    a, b, stranger, _ = chat
    ca, cb, cs = ws_client(a), ws_client(b), ws_client(stranger)
    cs.emit("typing", {"receiver_id": a.id, "is_typing": True})
    assert _events(ca, "typing_started") == []
    cb.emit("typing", {"receiver_id": a.id, "is_typing": True})
    assert _events(ca, "typing_started")[0]["user_id"] == b.id
    cb.emit("typing", {"receiver_id": a.id, "is_typing": False})
    assert _events(ca, "typing_stopped")[0]["user_id"] == b.id
