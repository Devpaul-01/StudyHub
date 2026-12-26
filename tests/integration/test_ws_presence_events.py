"""Contract for `user_status_changed`: connections are told when you come online or go offline."""


def _status_events(client):
    return [e["args"][0] for e in client.get_received() if e["name"] == "user_status_changed"]


def test_online_connections_are_told_when_you_arrive_and_leave(ws_client, db_session, make_user, make_connection):
    me, friend, stranger = make_user(), make_user(), make_user()
    make_connection(me, friend, status="accepted")
    db_session.commit()
    friend_socket, stranger_socket = ws_client(friend), ws_client(stranger)
    friend_socket.get_received()
    stranger_socket.get_received()

    my_socket = ws_client(me)

    assert _status_events(friend_socket) == [{"user_id": me.id, "is_online": True}]
    assert _status_events(stranger_socket) == []

    my_socket.disconnect()

    assert _status_events(friend_socket) == [{"user_id": me.id, "is_online": False}]
    assert _status_events(stranger_socket) == []
