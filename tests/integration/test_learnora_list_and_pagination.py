"""
Conversation list query shape (LRN-05) and pagination input validation
(LRN-20, API half).
"""

import json

import pytest
from sqlalchemy import event

from tests.integration.test_learnora_chat_route import _conversation

pytestmark = pytest.mark.integration


def _messages(n):
    out = []
    for i in range(n):
        role = "user" if i % 2 == 0 else "assistant"
        out.append({
            "role": role,
            "content": f"message {i} " + "x" * 80,
            "timestamp": f"2024-01-01T00:{i // 60:02d}:{i % 60:02d}",
            "attachments": [],
        })
    return out


@pytest.fixture
def captured_sql(app):
    from extensions import db

    statements = []

    def _capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(db.engine, "before_cursor_execute", _capture)
    yield statements
    event.remove(db.engine, "before_cursor_execute", _capture)


class TestListQuery:
    def test_list_select_does_not_load_message_blobs(
        self, client, db_session, make_user, auth_headers, captured_sql
    ):
        """LRN-05: 50 conversations x 500 messages used to be deserialised on
        every sidebar load and then thrown away."""
        user = make_user()
        for _ in range(50):
            _conversation(db_session, user, messages=_messages(500), total_messages=500)
        db_session.commit()
        captured_sql.clear()

        resp = client.get("/student/learnora/api/conversation/list?limit=50", headers=auth_headers(user))

        assert resp.status_code == 200
        assert resp.get_json()["count"] == 50
        list_selects = [
            s for s in captured_sql if "FROM ai_conversations" in s and s.lstrip().upper().startswith("SELECT")
        ]
        assert list_selects, "expected the list query to have run"
        for statement in list_selects:
            assert "ai_conversations.messages" not in statement
            assert "last_incomplete_message" not in statement

    def test_list_response_shape_is_unchanged(self, client, db_session, make_user, auth_headers):
        user = make_user()
        _conversation(db_session, user, messages=_messages(4), total_messages=4)
        db_session.commit()

        resp = client.get("/student/learnora/api/conversation/list", headers=auth_headers(user))

        item = resp.get_json()["data"][0]
        assert set(item) == {
            "conversation_id", "title", "total_messages", "tokens_used",
            "is_last_message_complete", "last_message_at", "created_at",
        }
        assert item["total_messages"] == 4

    @pytest.mark.parametrize("limit, expected", [("0", 1), ("-3", 1), ("1000", 3), ("abc", 3)])
    def test_list_limit_is_clamped(
        self, client, db_session, make_user, auth_headers, limit, expected
    ):
        user = make_user()
        for _ in range(3):
            _conversation(db_session, user)
        db_session.commit()

        resp = client.get(f"/student/learnora/api/conversation/list?limit={limit}", headers=auth_headers(user))

        assert resp.status_code == 200
        assert resp.get_json()["count"] == expected


class TestMessagePagination:
    def _get(self, client, auth_headers, user, conv_id, query):
        return client.get(
            f"/student/learnora/api/conversations/{conv_id}?{query}", headers=auth_headers(user)
        )

    def test_pages_walk_back_through_history_without_gaps(
        self, client, db_session, make_user, auth_headers
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=_messages(120), total_messages=120)
        db_session.commit()

        seen = []
        page = 1
        while True:
            body = self._get(client, auth_headers, user, conv.id, f"page={page}&per_page=50").get_json()["data"]
            seen = [m["content"] for m in body["messages"]] + seen
            if not body["pagination"]["has_more"]:
                break
            page += 1

        assert page == 3
        assert len(seen) == 120
        assert seen[0].startswith("message 0 ") and seen[-1].startswith("message 119 ")

    @pytest.mark.parametrize("query", [
        "page=0", "page=-4", "per_page=0", "per_page=-5", "per_page=100000", "page=abc&per_page=xyz",
        "page=99999999999999999999",
    ])
    def test_out_of_range_paging_values_are_clamped_not_errors(
        self, client, db_session, make_user, auth_headers, query
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=_messages(30), total_messages=30)
        db_session.commit()

        resp = self._get(client, auth_headers, user, conv.id, query)

        assert resp.status_code == 200
        pagination = resp.get_json()["data"]["pagination"]
        assert 1 <= pagination["per_page"] <= 100
        assert pagination["page"] >= 1
        assert json.dumps(resp.get_json())  # serialisable


class TestBeforeCursor:
    def _get(self, client, auth_headers, user, conv_id, query):
        return client.get(
            f"/student/learnora/api/conversations/{conv_id}?{query}", headers=auth_headers(user)
        ).get_json()["data"]

    def test_before_cursor_returns_the_turns_just_before_the_oldest_loaded(
        self, client, db_session, make_user, auth_headers
    ):
        user = make_user()
        msgs = _messages(120)
        conv = _conversation(db_session, user, messages=msgs, total_messages=120)
        db_session.commit()

        first = self._get(client, auth_headers, user, conv.id, "page=1&per_page=50")
        oldest = first["messages"][0]["timestamp"]
        older = self._get(client, auth_headers, user, conv.id, f"page=1&per_page=50&before={oldest}")

        assert [m["content"][:12] for m in older["messages"][-1:]] == [msgs[69]["content"][:12]]
        assert len(older["messages"]) == 50
        assert older["pagination"]["has_more"] is True
        assert all(m["timestamp"] < oldest for m in older["messages"])

    def test_cursor_is_stable_when_new_messages_arrive_between_requests(
        self, client, db_session, make_user, auth_headers
    ):
        """Page numbers drift when turns are appended; the cursor does not."""
        from extensions import db
        from models import AIConversation

        user = make_user()
        msgs = _messages(120)
        conv = _conversation(db_session, user, messages=list(msgs), total_messages=120)
        db_session.commit()

        first = self._get(client, auth_headers, user, conv.id, "page=1&per_page=50")
        oldest = first["messages"][0]["timestamp"]

        row = db.session.get(AIConversation, conv.id)
        row.messages = list(row.messages) + [
            {"role": "user", "content": "new a", "timestamp": "2024-02-01T00:00:00", "attachments": []},
            {"role": "assistant", "content": "new b", "timestamp": "2024-02-01T00:00:01", "attachments": []},
        ]
        row.total_messages = 122
        db.session.commit()

        older = self._get(client, auth_headers, user, conv.id, f"page=1&per_page=50&before={oldest}")
        everything = [m["content"] for m in older["messages"]] + [m["content"] for m in first["messages"]]

        assert everything == [m["content"] for m in msgs[20:120]]  # contiguous, nothing skipped or repeated

    def test_cursor_walks_to_the_start_of_history(self, client, db_session, make_user, auth_headers):
        user = make_user()
        msgs = _messages(70)
        conv = _conversation(db_session, user, messages=msgs, total_messages=70)
        db_session.commit()

        loaded = self._get(client, auth_headers, user, conv.id, "page=1&per_page=50")["messages"]
        while True:
            body = self._get(
                client, auth_headers, user, conv.id,
                f"page=1&per_page=50&before={loaded[0]['timestamp']}",
            )
            loaded = body["messages"] + loaded
            if not body["pagination"]["has_more"]:
                break

        assert [m["content"] for m in loaded] == [m["content"] for m in msgs]

    def test_cursor_older_than_everything_returns_empty_page(
        self, client, db_session, make_user, auth_headers
    ):
        user = make_user()
        conv = _conversation(db_session, user, messages=_messages(5), total_messages=5)
        db_session.commit()

        body = self._get(client, auth_headers, user, conv.id, "before=1999-01-01T00:00:00")

        assert body["messages"] == []
        assert body["pagination"]["has_more"] is False


class TestTimestampsCarryAZone:
    """LRN-18: naive-UTC columns were serialised without a zone, which browsers
    read as local time (an hour off in Lagos)."""

    def test_list_and_detail_timestamps_end_in_z(self, client, db_session, make_user, auth_headers):
        import datetime

        user = make_user()
        conv = _conversation(db_session, user, messages=_messages(2), total_messages=2)
        conv.last_message_at = datetime.datetime(2026, 11, 25, 4, 55, 0)
        db_session.commit()

        listed = client.get("/student/learnora/api/conversation/list", headers=auth_headers(user)).get_json()["data"][0]
        detail = client.get(f"/student/learnora/api/conversations/{conv.id}", headers=auth_headers(user)).get_json()["data"]

        assert listed["last_message_at"] == "2026-11-25T04:55:00Z"
        assert listed["created_at"].endswith("Z")
        assert detail["last_message_at"] == "2026-11-25T04:55:00Z"
        assert detail["created_at"].endswith("Z")

    def test_conversation_with_no_activity_time_falls_back_to_created_at(
        self, client, db_session, make_user, auth_headers
    ):
        """A cleared/new chat has last_message_at NULL; the list shows (and sorts
        by) when it was created instead of an empty time."""
        user = make_user()
        conv = _conversation(db_session, user)
        conv.last_message_at = None
        db_session.commit()

        listed = client.get("/student/learnora/api/conversation/list", headers=auth_headers(user)).get_json()["data"][0]

        assert listed["last_message_at"] == listed["created_at"]
