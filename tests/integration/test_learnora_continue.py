"""
Continue (LRN-14): resuming a truncated reply extends THAT reply. It used to
store a fake user turn ("continue") plus a second assistant message, send the
truncated text to the model twice, and leave the stored history different from
what the student saw.
"""

import json

import pytest

from tests.integration.test_learnora_chat_route import (
    _FakeAssistant,
    _conversation,
    _parse_sse_events,
    fake_provider_and_assistant,  # noqa: F401  (fixture)
)

pytestmark = pytest.mark.integration

CHAT = "/student/learnora/api/chat"


def _truncated_history():
    return [
        {"role": "user", "content": "explain recursion", "timestamp": "2024-01-01T00:00:00",
         "attachments": [], "is_continue": False},
        {"role": "assistant", "content": "Recursion is when a function", "model": "m", "provider": "p",
         "timestamp": "2024-01-01T00:00:01", "is_complete": False, "stop_reason": "length"},
    ]


def _continue(client, headers, conv_id):
    return client.post(
        CHAT,
        data={"conversation_id": str(conv_id), "message": "continue", "is_continue": "true"},
        headers=headers,
        content_type="multipart/form-data",
    )


class _TailAssistant(_FakeAssistant):
    def __init__(self, provider, conversation_messages_copy):
        super().__init__(provider, conversation_messages_copy)
        _TailAssistant.seen_history = conversation_messages_copy

    def stream_response(self, messages, has_images=False):
        yield f"data: {json.dumps({'content': ' calls itself.'})}\n\n"
        yield f"data: {json.dumps({'complete': True})}\n\n"


@pytest.fixture
def tail_assistant(fake_provider_and_assistant, monkeypatch):
    monkeypatch.setattr(fake_provider_and_assistant, "StudyAssistant", _TailAssistant)
    return _TailAssistant


def _reload(conv_id):
    from extensions import db
    from models import AIConversation

    db.session.expire_all()
    return db.session.get(AIConversation, conv_id)


def test_continue_extends_the_truncated_reply_in_place(
    client, db_session, make_user, auth_headers, csrf_headers, tail_assistant
):
    user = make_user()
    conv = _conversation(db_session, user, messages=_truncated_history(), total_messages=2,
                         is_last_message_complete=False, last_incomplete_message="Recursion is when a function")
    conv_id = conv.id
    db_session.commit()

    resp = _continue(client, {**auth_headers(user), **csrf_headers(client)}, conv_id)
    events = _parse_sse_events(resp.get_data(as_text=True))

    assert events[-1]["type"] == "done" and events[-1]["complete"] is True
    stored = _reload(conv_id)
    assert [m["role"] for m in stored.messages] == ["user", "assistant"]  # no fake user turn, no 2nd reply
    assert stored.messages[-1]["content"] == "Recursion is when a function calls itself."
    assert stored.messages[-1]["is_complete"] is True
    assert stored.total_messages == 2
    assert stored.is_last_message_complete is True
    assert stored.last_incomplete_message is None


def test_the_model_sees_the_truncated_text_once_and_a_fixed_instruction(
    client, db_session, make_user, auth_headers, csrf_headers, tail_assistant
):
    user = make_user()
    conv = _conversation(db_session, user, messages=_truncated_history(), total_messages=2,
                         is_last_message_complete=False, last_incomplete_message="Recursion is when a function")
    db_session.commit()
    _FakeAssistant.build_messages_calls = []

    _continue(client, {**auth_headers(user), **csrf_headers(client)}, conv.id).get_data()

    (user_input,) = _FakeAssistant.build_messages_calls
    assert "Continue your previous reply" in user_input
    assert "Recursion is when a function" not in user_input  # it is in the history, not repeated
    assert tail_assistant.seen_history[-1]["content"] == "Recursion is when a function"


def test_continue_with_nothing_to_continue_is_refused_and_changes_nothing(
    client, db_session, make_user, auth_headers, csrf_headers, tail_assistant
):
    user = make_user()
    complete = _truncated_history()
    complete[-1]["is_complete"] = True
    conv = _conversation(db_session, user, messages=complete, total_messages=2)
    conv_id = conv.id
    db_session.commit()

    resp = _continue(client, {**auth_headers(user), **csrf_headers(client)}, conv_id)

    assert resp.status_code == 409
    assert resp.get_json()["code"] == "nothing_to_continue"
    assert _reload(conv_id).messages == complete


def test_a_failed_continue_leaves_the_reply_resumable(
    client, db_session, make_user, auth_headers, csrf_headers, fake_provider_and_assistant, monkeypatch
):
    class _Failing(_FakeAssistant):
        def stream_response(self, messages, has_images=False):
            yield f"data: {json.dumps({'error': 'boom'})}\n\n"

    monkeypatch.setattr(fake_provider_and_assistant, "StudyAssistant", _Failing)
    user = make_user()
    conv = _conversation(db_session, user, messages=_truncated_history(), total_messages=2,
                         is_last_message_complete=False, last_incomplete_message="Recursion is when a function")
    conv_id = conv.id
    db_session.commit()

    _continue(client, {**auth_headers(user), **csrf_headers(client)}, conv_id).get_data()

    stored = _reload(conv_id)
    assert stored.messages[-1]["content"] == "Recursion is when a function"
    assert stored.messages[-1]["is_complete"] is False
    assert stored.is_last_message_complete is False
    assert stored.last_incomplete_message == "Recursion is when a function"
    assert len(stored.messages) == 2


def test_a_continuation_that_is_cut_off_again_stays_resumable(
    client, db_session, make_user, auth_headers, csrf_headers, fake_provider_and_assistant, monkeypatch
):
    class _CutOff(_FakeAssistant):
        def stream_response(self, messages, has_images=False):
            yield f"data: {json.dumps({'content': ' calls itself'})}\n\n"
            yield f"data: {json.dumps({'complete': False, 'can_continue': True, 'finish_reason': 'length'})}\n\n"

    monkeypatch.setattr(fake_provider_and_assistant, "StudyAssistant", _CutOff)
    user = make_user()
    conv = _conversation(db_session, user, messages=_truncated_history(), total_messages=2,
                         is_last_message_complete=False, last_incomplete_message="Recursion is when a function")
    conv_id = conv.id
    db_session.commit()

    _continue(client, {**auth_headers(user), **csrf_headers(client)}, conv_id).get_data()

    stored = _reload(conv_id)
    assert stored.messages[-1]["content"] == "Recursion is when a function calls itself"
    assert stored.messages[-1]["is_complete"] is False
    assert stored.last_incomplete_message == "Recursion is when a function calls itself"
