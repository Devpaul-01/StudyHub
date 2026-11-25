"""
Learnora quota atomicity (LRN-09) and per-conversation concurrency (LRN-04).

SQLite cannot reproduce Postgres row-lock timing, so these tests pin the
behaviour the fix guarantees (single conditional UPDATE, race-tolerant row
creation, one in-flight reply per conversation, no orphan reply after a
clear) rather than claiming a real concurrent-load result.
"""

import datetime
import json

import pytest

from tests.integration.test_learnora_chat_route import (  # noqa: F401  (fixture re-exported)
    _conversation,
    _load_conversation_raw,
    _load_quota_raw,
    fake_provider_and_assistant,
)

pytestmark = pytest.mark.integration


def _post_chat(client, headers, conversation_id, message="hello"):
    return client.post(
        "/student/learnora/api/chat",
        data={"conversation_id": str(conversation_id), "message": message},
        headers=headers,
        content_type="multipart/form-data",
    )


# ---------------------------------------------------------------------------
# LRN-09: quota
# ---------------------------------------------------------------------------

class TestQuotaAtomicity:
    def _row(self, db_session, user, **kw):
        from models import AIUsageQuota

        today = datetime.datetime.utcnow().date()
        row = AIUsageQuota(
            user_id=user.id,
            daily_messages_limit=kw.pop("limit", 1),
            daily_messages_used=kw.pop("used", 0),
            last_reset_date=kw.pop("last_reset_date", today),
        )
        db_session.add(row)
        db_session.commit()
        return row

    def test_charge_is_a_single_conditional_update(self, app, db_session, make_user):
        """The check and the increment are one statement: with one message
        left, exactly one of two back-to-back reservations wins."""
        from routes.student.learnora import _try_charge_quota, _utc_today

        user = make_user()
        self._row(db_session, user, limit=1, used=0)
        today = _utc_today()

        assert _try_charge_quota(user.id, today) is True
        assert _try_charge_quota(user.id, today) is False
        db_session.commit()
        assert _load_quota_raw(user.id)["daily_messages_used"] == 1

    def test_first_request_of_a_new_day_resets_the_counter_atomically(
        self, app, db_session, make_user
    ):
        from routes.student.learnora import _try_charge_quota, _utc_today

        user = make_user()
        yesterday = _utc_today() - datetime.timedelta(days=1)
        self._row(db_session, user, limit=5, used=5, last_reset_date=yesterday)

        assert _try_charge_quota(user.id, _utc_today()) is True
        db_session.commit()
        row = _load_quota_raw(user.id)
        assert row["daily_messages_used"] == 1
        assert str(row["last_reset_date"]) == str(_utc_today())

    def test_quota_day_is_utc_not_server_local(self):
        from routes.student.learnora import _utc_today

        assert _utc_today() == datetime.datetime.utcnow().date()

    def test_row_creation_survives_the_first_message_race(
        self, app, db_session, make_user, monkeypatch
    ):
        """Another request inserts the row between our existence check and our
        INSERT: the unique-constraint loser must not blow up."""
        from extensions import db
        from routes.student.learnora import _ensure_quota_row, _utc_today

        user = make_user()
        self._row(db_session, user, limit=50, used=3)  # the "winner" already inserted

        real_execute = db.session.execute
        state = {"blinded": False}

        class _NoRow:
            def first(self):
                return None

        def blind_first_existence_check(stmt, *a, **kw):
            if not state["blinded"] and "ai_usage_quotas.id" in str(stmt):
                state["blinded"] = True
                return _NoRow()
            return real_execute(stmt, *a, **kw)

        monkeypatch.setattr(db.session, "execute", blind_first_existence_check)

        _ensure_quota_row(user.id, _utc_today())  # must not raise IntegrityError
        db_session.commit()

        assert state["blinded"] is True
        assert _load_quota_raw(user.id)["daily_messages_used"] == 3

    def test_http_at_the_limit_returns_429_with_a_code(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant,
    ):
        user = make_user()
        conv = _conversation(db_session, user)
        self._row(db_session, user, limit=2, used=2)
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _post_chat(client, headers, conv.id)

        assert resp.status_code == 429
        assert resp.get_json()["code"] == "daily_limit_reached"

    def test_losing_the_race_for_the_last_message_stages_nothing(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, monkeypatch,
    ):
        """If the atomic charge loses to a concurrent request, the user turn
        that was staged in the same transaction must not be committed."""
        import routes.student.learnora as learnora_module

        user = make_user()
        conv = _conversation(db_session, user)
        conv_id = conv.id
        self._row(db_session, user, limit=5, used=0)
        monkeypatch.setattr(learnora_module, "_try_charge_quota", lambda *a, **k: False)
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _post_chat(client, headers, conv_id)

        assert resp.status_code == 429
        assert resp.get_json()["code"] == "daily_limit_reached"
        assert _load_conversation_raw(conv_id)["messages"] == []


# ---------------------------------------------------------------------------
# LRN-04: one in-flight reply per conversation, no orphan replies
# ---------------------------------------------------------------------------

class TestTurnLock:
    def test_second_concurrent_chat_on_the_same_conversation_gets_409(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, fakeredis_client,
    ):
        user = make_user()
        conv = _conversation(db_session, user)
        conv_id = conv.id
        db_session.commit()  # the raw read below uses another connection (PostgreSQL)
        fakeredis_client.set(f"sh:1:learnora:turn:{conv_id}", "another-request", ex=60)
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _post_chat(client, headers, conv_id)

        assert resp.status_code == 409
        assert resp.get_json()["code"] == "turn_in_progress"
        assert _load_conversation_raw(conv_id)["messages"] == []  # nothing appended
        # the other request's lock is untouched
        assert fakeredis_client.get(f"sh:1:learnora:turn:{conv_id}") == "another-request"

    def test_lock_is_released_after_a_normal_reply(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, fakeredis_client,
    ):
        user = make_user()
        conv = _conversation(db_session, user)
        conv_id = conv.id
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _post_chat(client, headers, conv_id)
        resp.get_data()  # drain the stream

        assert resp.status_code == 200
        assert fakeredis_client.get(f"sh:1:learnora:turn:{conv_id}") is None

    def test_lock_is_released_when_the_request_is_rejected_before_streaming(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, fakeredis_client,
    ):
        user = make_user()
        conv = _conversation(db_session, user)
        conv_id = conv.id
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _post_chat(client, headers, conv_id, message="   ")  # empty -> 400

        assert resp.status_code == 400
        assert fakeredis_client.get(f"sh:1:learnora:turn:{conv_id}") is None

    def test_lock_is_released_when_the_client_disconnects_mid_stream(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, fakeredis_client, monkeypatch,
    ):
        from tests.integration.test_learnora_chat_route import _LongAssistant

        monkeypatch.setattr(fake_provider_and_assistant, "StudyAssistant", _LongAssistant)
        user = make_user()
        conv = _conversation(db_session, user)
        conv_id = conv.id
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = client.post(
            "/student/learnora/api/chat",
            data={"conversation_id": str(conv_id), "message": "hello"},
            headers=headers,
            content_type="multipart/form-data",
            buffered=False,
        )
        it = iter(resp.response)
        for _ in range(3):
            next(it)
        resp.close()

        assert fakeredis_client.get(f"sh:1:learnora:turn:{conv_id}") is None

    def test_redis_outage_fails_open(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, raising_redis_client,
    ):
        user = make_user()
        conv = _conversation(db_session, user)
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _post_chat(client, headers, conv.id)
        resp.get_data()

        assert resp.status_code == 200

    def test_different_conversations_do_not_block_each_other(
        self, client, db_session, make_user, auth_headers, csrf_headers,
        fake_provider_and_assistant, fakeredis_client,
    ):
        user = make_user()
        busy = _conversation(db_session, user)
        free = _conversation(db_session, user)
        fakeredis_client.set(f"sh:1:learnora:turn:{busy.id}", "x", ex=60)
        headers = {**auth_headers(user), **csrf_headers(client)}

        resp = _post_chat(client, headers, free.id)
        resp.get_data()

        assert resp.status_code == 200


class TestNoOrphanReplyAfterClear:
    def test_reply_is_dropped_and_quota_refunded_when_the_question_is_gone(
        self, app, db_session, make_user
    ):
        """The student cleared the conversation while the reply was being
        generated: the answer must not be appended to an emptied chat."""
        from models import AIUsageQuota
        from routes.student.learnora import _persist_assistant_turn, _utc_today

        user = make_user()
        conv = _conversation(db_session, user, messages=[], total_messages=0)  # cleared
        conv_id = conv.id
        db_session.add(AIUsageQuota(
            user_id=user.id, daily_messages_limit=5, daily_messages_used=1,
            last_reset_date=_utc_today(),
        ))
        db_session.commit()

        _persist_assistant_turn(
            conv_id,
            full_response="an answer to a question that no longer exists",
            model="m",
            provider_name="p",
            is_complete=True,
            error_occurred=False,
            stop_reason=None,
            input_tokens=10,
            user_turn_timestamp="2024-01-01T00:00:00",
            refund_quota_for=(user.id, _utc_today()),
        )

        row = _load_conversation_raw(conv_id)
        assert row["messages"] == []
        assert row["total_messages"] == 0
        assert _load_quota_raw(user.id)["daily_messages_used"] == 0
