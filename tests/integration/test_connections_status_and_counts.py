"""The lightweight relationship lookup and the received-request counts."""
import pytest

from models import Connection

STATUS = "/student/connections/status"
COUNT = "/student/connections/requests/received/count"


def _row(db_session, requester, receiver, status, **extra):
    row = Connection(requester_id=requester.id, receiver_id=receiver.id, status=status, **extra)
    db_session.add(row)
    db_session.commit()
    return row


def _status(client, auth_headers, csrf_headers, me, other_id):
    headers = {**auth_headers(me), **csrf_headers(client)}
    resp = client.post(STATUS, json={"user_ids": [other_id]}, headers=headers)
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()["data"]["statuses"][str(other_id)]


def test_every_relationship_state(client, db_session, make_user, auth_headers, csrf_headers):
    me, friend, asked, asker, stranger, declined = (make_user() for _ in range(6))
    _row(db_session, me, friend, "accepted")
    sent = _row(db_session, me, asked, "pending")
    received = _row(db_session, asker, me, "pending")
    _row(db_session, declined, me, "rejected")

    assert _status(client, auth_headers, csrf_headers, me, friend.id) == {"state": "connected"}
    assert _status(client, auth_headers, csrf_headers, me, asked.id) == {"state": "pending_sent", "request_id": sent.id}
    assert _status(client, auth_headers, csrf_headers, me, asker.id) == {"state": "pending_received", "request_id": received.id}
    assert _status(client, auth_headers, csrf_headers, me, stranger.id) == {"state": "none"}
    assert _status(client, auth_headers, csrf_headers, me, declined.id) == {"state": "none"}
    assert _status(client, auth_headers, csrf_headers, me, me.id) == {"state": "self"}


def test_a_block_is_only_visible_to_the_blocker(client, db_session, make_user, auth_headers, csrf_headers):
    """The blocked person must not be able to find out that they were blocked."""
    blocker, blocked = make_user(), make_user()
    _row(db_session, blocker, blocked, "blocked", blocked_by_id=blocker.id)

    assert _status(client, auth_headers, csrf_headers, blocker, blocked.id) == {"state": "blocked"}
    assert _status(client, auth_headers, csrf_headers, blocked, blocker.id) == {"state": "none"}


def test_batch_answers_many_users_at_once(client, db_session, make_user, auth_headers, csrf_headers):
    me, friend, stranger = make_user(), make_user(), make_user()
    _row(db_session, friend, me, "accepted")
    headers = {**auth_headers(me), **csrf_headers(client)}

    resp = client.post(STATUS, json={"user_ids": [friend.id, stranger.id, friend.id]}, headers=headers)

    assert resp.status_code == 200
    assert resp.get_json()["data"]["statuses"] == {
        str(friend.id): {"state": "connected"},
        str(stranger.id): {"state": "none"},
    }


@pytest.mark.parametrize("body", [{}, {"user_ids": []}, {"user_ids": "1"}, {"user_ids": [0]}, {"user_ids": [True]}, {"user_ids": ["2"]}, {"user_ids": list(range(1, 102))}])
def test_batch_validation(client, make_user, auth_headers, csrf_headers, body):
    me = make_user()
    resp = client.post(STATUS, json=body, headers={**auth_headers(me), **csrf_headers(client)})
    assert resp.status_code == 400


def test_counts_all_pending_requests_and_the_unseen_ones(client, db_session, make_user, auth_headers):
    me, a, b, c, d = (make_user() for _ in range(5))
    _row(db_session, a, me, "pending")
    _row(db_session, b, me, "pending", receiver_seen=True)
    _row(db_session, c, me, "accepted")
    _row(db_session, me, d, "pending")  # sent by me: not waiting on me

    data = client.get(COUNT, headers=auth_headers(me)).get_json()["data"]

    assert data == {"pending": 2, "unseen": 1}


def test_lookups_need_a_signed_in_user(client, csrf_headers):
    assert client.post(STATUS, json={"user_ids": [1]}, headers=csrf_headers(client)).status_code == 401
    assert client.get(COUNT).status_code == 401
