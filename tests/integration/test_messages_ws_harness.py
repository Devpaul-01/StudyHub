"""Smoke test for the WebSocket harness fixtures in conftest.py."""


def test_ws_client_connects_and_receives_events(ws_client, make_user, db_session):
    user = make_user()
    db_session.commit()
    client = ws_client(user)
    assert client.is_connected()
    client.emit("ping")
    assert any(e["name"] == "pong" for e in client.get_received())
