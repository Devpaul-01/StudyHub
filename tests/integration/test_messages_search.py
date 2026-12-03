"""Message search respects deletes/clears, connections and LIKE escaping (MSG-11, MSG-25)."""
import pytest


@pytest.fixture
def pair(db_session, make_user, make_connection):
    a, b = make_user(), make_user()
    make_connection(a, b, status="accepted")
    db_session.commit()
    return a, b


def _search(client, headers, q, **params):
    return client.get("/student/messages/search", headers=headers, query_string={"q": q, **params})


def _bodies(resp):
    return sorted(r["body"] for r in resp.get_json()["data"]["results"])


def test_finds_visible_messages_and_matches_special_characters_literally(client, pair, make_message, db_session, auth_headers):
    a, b = pair
    make_message(a, b, body="Tom & Jerry <3")
    make_message(b, a, body="100% sure")
    make_message(a, b, body="1000 sure")
    db_session.commit()
    assert _bodies(_search(client, auth_headers(a), "&")) == ["Tom & Jerry <3"]
    assert _bodies(_search(client, auth_headers(a), "100%")) == ["100% sure"]      # % is not a wildcard
    assert _bodies(_search(client, auth_headers(a), "_ure")) == []                  # nor is _


def test_deleted_cleared_and_foreign_deletes_are_not_searchable(client, pair, make_message, db_session, auth_headers):
    a, b = pair
    deleted_for_me = make_message(b, a, body="secret one")
    deleted_for_me.deleted_by_receiver = True
    make_message(a, b, body="secret two", is_deleted=True)
    kept = make_message(a, b, body="secret three")
    db_session.commit()
    assert _bodies(_search(client, auth_headers(a), "secret")) == ["secret three"]
    # the partner deleting a message for themselves doesn't hide it from me
    kept.deleted_by_receiver = True
    db_session.commit()
    assert _bodies(_search(client, auth_headers(a), "secret three")) == ["secret three"]


def test_no_results_from_disconnected_partners(client, make_user, make_connection, make_message, db_session, auth_headers):
    a, stranger = make_user(), make_user()
    make_connection(a, stranger, status="blocked")
    make_message(stranger, a, body="from a blocked partner")
    db_session.commit()
    assert _bodies(_search(client, auth_headers(a), "blocked")) == []


def test_validation(client, pair, auth_headers):
    a, _ = pair
    assert _search(client, auth_headers(a), "").status_code == 422
    assert _search(client, auth_headers(a), "x" * 101).status_code == 422
