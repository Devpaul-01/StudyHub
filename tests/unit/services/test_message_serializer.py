import datetime
from types import SimpleNamespace

from services.message_serializer import serialize_message, utc_iso


def _msg(**kw):
    base = dict(
        id=1, sender_id=1, receiver_id=2, subject=None, body="hi", status="sent",
        resources=None, sent_at=datetime.datetime(2026, 1, 1, 12, 0, 0),
        deleted_by_sender=False, deleted_by_receiver=False, is_read=False,
        read_at=None, is_deleted=False, client_temp_id="t1",
    )
    base.update(kw)
    return SimpleNamespace(**base)


def _user(uid):
    return SimpleNamespace(id=uid, username=f"u{uid}", name=f"User {uid}", avatar=None)


def test_utc_iso_adds_z_for_naive_and_aware():
    assert utc_iso(datetime.datetime(2026, 1, 1, 12)) == "2026-01-01T12:00:00Z"
    aware = datetime.datetime(2026, 1, 1, 13, tzinfo=datetime.timezone(datetime.timedelta(hours=1)))
    assert utc_iso(aware) == "2026-01-01T12:00:00Z"
    assert utc_iso(None) is None


def test_serialize_message_shape_and_from_me():
    users = {1: _user(1), 2: _user(2)}
    data = serialize_message(_msg(), viewer_id=1, users=users, reactions={})
    assert data["body"] == "hi"
    assert data["from_me"] is True
    assert data["sent_at"].endswith("Z")
    assert data["resources"] == [] and data["has_media"] is False
    assert data["client_temp_id"] == "t1"
    assert serialize_message(_msg(), viewer_id=2, users=users, reactions={})["from_me"] is False


def test_serialize_message_reactions_and_legacy_partner_reaction():
    users = {1: _user(1), 2: _user(2)}
    reactions = {1: {"love": {"emoji": "❤️", "count": 1, "users": [2]}}}
    data = serialize_message(_msg(), viewer_id=1, users=users, reactions=reactions)
    assert data["reactions"]["love"]["count"] == 1
    assert data["reaction_type"] == "love"
