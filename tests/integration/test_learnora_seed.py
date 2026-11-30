"""
"Ask Learnora -> Continue in chat" seeds (LRN-15): long seeds are bounded
explicitly (keeping the closing instruction) instead of cut at 2,000 chars.
"""

import pytest

from routes.student.learnora import MAX_SEED_CHARS, _prepare_seed
from tests.integration.test_learnora_chat_route import _conversation  # noqa: F401

pytestmark = pytest.mark.integration

NEW = "/student/learnora/api/conversation/new"
CLOSING = "\n\nLet's continue from here."


def _seed_of(n):
    return "Regarding the post:\n\nQ: what is it?\n\nA: " + ("x" * n) + CLOSING


class TestPrepareSeed:
    def test_short_seed_is_untouched(self):
        assert _prepare_seed("  hello  ") == ("hello", False)

    def test_seed_at_the_limit_is_untouched(self):
        text = "y" * MAX_SEED_CHARS
        assert _prepare_seed(text) == (text, False)

    def test_long_seed_is_shortened_within_the_limit_and_keeps_head_and_closing_line(self):
        seed, shortened = _prepare_seed(_seed_of(20000))

        assert shortened is True
        assert len(seed) <= MAX_SEED_CHARS
        assert seed.startswith("Regarding the post:")
        assert seed.endswith("Let's continue from here.")
        assert "shortened" in seed

    def test_empty_and_none(self):
        assert _prepare_seed(None) == ("", False)


class TestSeededConversation:
    def test_a_4000_char_seed_is_stored_whole(self, client, db_session, make_user, auth_headers, csrf_headers):
        """The audit's L11 reproduction: 4,036 chars used to be cut to 2,000."""
        from extensions import db
        from models import AIConversation

        user = make_user()
        seed = _seed_of(4000)

        resp = client.post(NEW, headers={**auth_headers(user), **csrf_headers(client)}, json={"initial_message": seed})

        body = resp.get_json()["data"]
        assert resp.status_code == 201
        assert body["initial_message"] == seed.strip()
        assert body["seed_shortened"] is False
        stored = db.session.get(AIConversation, body["conversation_id"])
        assert stored.messages[0]["content"].endswith("Let's continue from here.")

    def test_a_huge_seed_is_shortened_explicitly_and_flagged(
        self, client, db_session, make_user, auth_headers, csrf_headers
    ):
        user = make_user()

        resp = client.post(NEW, headers={**auth_headers(user), **csrf_headers(client)},
                           json={"initial_message": _seed_of(30000)})

        body = resp.get_json()["data"]
        assert body["seed_shortened"] is True
        assert len(body["initial_message"]) <= MAX_SEED_CHARS
        assert body["initial_message"].endswith("Let's continue from here.")
