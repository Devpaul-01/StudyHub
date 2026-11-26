"""
"New chat" behaviour (LRN-21): no row per click, no AI rate-limit burn for a
chat that makes no AI call, and a list order that does not depend on how the
database sorts NULLs.
"""

import datetime

import pytest

from models import AIConversation
from tests.integration.test_learnora_chat_route import _conversation
from tests.integration.test_learnora_list_and_pagination import _messages

pytestmark = pytest.mark.integration

NEW = "/student/learnora/api/conversation/new"
LIST = "/student/learnora/api/conversation/list"


def _headers(client, user, auth_headers, csrf_headers):
    # csrf_headers() rotates the cookie: call it once per test.
    return {**auth_headers(user), **csrf_headers(client)}


class TestNewChat:
    def test_repeated_clicks_reuse_the_one_empty_conversation(
        self, client, db_session, make_user, auth_headers, csrf_headers
    ):
        user = make_user()
        headers = _headers(client, user, auth_headers, csrf_headers)

        first = client.post(NEW, headers=headers, json={})
        second = client.post(NEW, headers=headers, json={})
        third = client.post(NEW, headers=headers, json={})

        assert first.status_code == 201
        assert second.status_code == third.status_code == 200
        ids = {r.get_json()["data"]["conversation_id"] for r in (first, second, third)}
        assert len(ids) == 1
        assert second.get_json()["data"]["reused"] is True
        assert AIConversation.query.filter_by(user_id=user.id).count() == 1

    def test_a_conversation_with_messages_is_not_reused(
        self, client, db_session, make_user, auth_headers, csrf_headers
    ):
        user = make_user()
        busy = _conversation(db_session, user, messages=_messages(2), total_messages=2)
        db_session.commit()

        resp = client.post(NEW, headers=_headers(client, user, auth_headers, csrf_headers), json={})

        assert resp.status_code == 201
        assert resp.get_json()["data"]["conversation_id"] != busy.id

    def test_archived_empty_conversation_is_not_handed_back(
        self, client, db_session, make_user, auth_headers, csrf_headers
    ):
        user = make_user()
        old = _conversation(db_session, user)
        old.is_archived = True
        db_session.commit()

        resp = client.post(NEW, headers=_headers(client, user, auth_headers, csrf_headers), json={})

        assert resp.status_code == 201
        assert resp.get_json()["data"]["conversation_id"] != old.id

    def test_another_users_empty_conversation_is_never_reused(
        self, client, db_session, make_user, auth_headers, csrf_headers
    ):
        owner, other = make_user(), make_user()
        theirs = _conversation(db_session, owner)
        db_session.commit()

        resp = client.post(NEW, headers=_headers(client, other, auth_headers, csrf_headers), json={})

        assert resp.status_code == 201
        assert resp.get_json()["data"]["conversation_id"] != theirs.id

    def test_a_seeded_new_chat_always_creates_a_conversation(
        self, client, db_session, make_user, auth_headers, csrf_headers, monkeypatch
    ):
        user = make_user()
        _conversation(db_session, user)  # an empty one exists
        db_session.commit()

        resp = client.post(
            NEW, headers=_headers(client, user, auth_headers, csrf_headers),
            json={"initial_message": "Explain recursion"},
        )

        assert resp.status_code == 201
        assert resp.get_json()["data"]["initial_message"] == "Explain recursion"


class TestNewChatRateLimit:
    def test_bare_new_chat_does_not_spend_the_ai_budget(
        self, client, db_session, make_user, auth_headers, csrf_headers
    ):
        """Eleven bare clicks used to hit 429 (10/hour AI tier)."""
        user = make_user()
        headers = _headers(client, user, auth_headers, csrf_headers)

        statuses = [client.post(NEW, headers=headers, json={}).status_code for _ in range(12)]

        assert 429 not in statuses
        assert set(statuses) <= {200, 201}


class TestListOrder:
    def test_most_recent_activity_first_and_empty_chats_by_creation_time(
        self, client, db_session, make_user, auth_headers
    ):
        user = make_user()
        now = datetime.datetime(2026, 11, 25, 12, 0, 0)

        old_active = _conversation(db_session, user, messages=_messages(2), total_messages=2)
        old_active.created_at = now - datetime.timedelta(days=5)
        old_active.last_message_at = now - datetime.timedelta(days=1)

        newer_active = _conversation(db_session, user, messages=_messages(2), total_messages=2)
        newer_active.created_at = now - datetime.timedelta(days=4)
        newer_active.last_message_at = now - datetime.timedelta(hours=1)

        # Older than both activity times, but with last_message_at NULL (as
        # after "clear"): must NOT float to the top the way NULLs do on Postgres.
        cleared = _conversation(db_session, user)
        cleared.created_at = now - datetime.timedelta(days=30)
        cleared.last_message_at = None
        db_session.commit()

        data = client.get(LIST, headers=auth_headers(user)).get_json()["data"]

        assert [c["conversation_id"] for c in data] == [newer_active.id, old_active.id, cleared.id]
        assert data[-1]["last_message_at"] is not None  # falls back to created_at for display
