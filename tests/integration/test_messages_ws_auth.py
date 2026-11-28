"""Socket authentication: connect is the only door (MSG-10)."""
from routes.student.helpers import _build_access_token


def _events(client, name):
    return [e["args"][0] for e in client.get_received() if e["name"] == name]


def test_authenticate_event_only_confirms_identity_without_duplicating_state(ws_client, ws_manager, make_user, db_session):
    user = make_user()
    db_session.commit()
    client = ws_client(user)
    before = list(ws_manager.online_users[user.id])
    client.emit("authenticate", {"token": None})
    assert _events(client, "authenticated") == [{"user_id": user.id}]
    assert ws_manager.online_users[user.id] == before     # no duplicate sid
    client.disconnect()
    assert user.id not in ws_manager.online_users          # nothing left behind


def test_suspended_user_cannot_connect(app, ws_manager, make_user, db_session):
    user = make_user()
    user.status = "suspended"
    db_session.commit()
    flask_client = app.test_client()
    flask_client.set_cookie("access_token", _build_access_token(user), domain="test.local")
    sio = ws_manager.socketio.test_client(app, flask_test_client=flask_client)
    assert not sio.is_connected()
    assert user.id not in ws_manager.online_users
