"""
An overall deadline on a streamed generation (LRN-23). The existing 60 s limit
is per socket read, so a provider that keeps dribbling tokens could pin a
worker for as long as it liked.
"""

import json

import pytest
from freezegun import freeze_time

from services import ai_provider_service
from services.ai_provider_service import StudyAssistant

PROVIDER = {
    "name": "test", "base_url": "http://x", "api_key": "k", "_provider_id": "gateway",
    "text_model": "m", "vision_model": "v", "supports_vision": False,
}


class _Response:
    status_code = 200

    def __init__(self, lines, on_line=None):
        self._lines, self._on_line = lines, on_line

    def raise_for_status(self):
        pass

    def iter_lines(self):
        for line in self._lines:
            if self._on_line:
                self._on_line()
            yield line


def _chunk(text):
    return ("data: " + json.dumps({"choices": [{"delta": {"content": text}}]})).encode()


def _events(assistant):
    out = []
    for raw in assistant.stream_response([{"role": "user", "content": "hi"}]):
        if raw.startswith("data: ") and raw.strip() != "data: [DONE]":
            out.append(json.loads(raw[6:]))
    return out


def _stream_with(monkeypatch, lines, tick=None, deadline="300"):
    monkeypatch.setenv("LLM_GATEWAY_STREAM_DEADLINE_SECONDS", deadline)
    monkeypatch.setattr(ai_provider_service.requests, "post", lambda *a, **k: _Response(lines, tick))
    return _events(StudyAssistant(PROVIDER, []))


def test_a_stream_that_outlives_the_deadline_ends_resumable_with_what_it_had(monkeypatch):
    with freeze_time("2026-01-01 12:00:00") as clock:
        events = _stream_with(
            monkeypatch,
            [_chunk("one "), _chunk("two "), _chunk("three "), _chunk("four ")],
            tick=lambda: clock.tick(60),  # each line "takes" a minute
            deadline="150",
        )

    text = "".join(e.get("content", "") for e in events)
    assert text.startswith("one two")
    assert "four" not in text
    assert {"incomplete": True, "reason": "deadline"} in events
    assert events[-1] == {"complete": False}


def test_a_stream_within_the_deadline_is_unaffected(monkeypatch):
    stop = ("data: " + json.dumps({"choices": [{"delta": {}, "finish_reason": "stop"}]})).encode()
    events = _stream_with(monkeypatch, [_chunk("hello"), stop])

    assert "".join(e.get("content", "") for e in events) == "hello"
    assert events[-1] == {"complete": True}
    assert not any(e.get("reason") == "deadline" for e in events)
