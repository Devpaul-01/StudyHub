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
