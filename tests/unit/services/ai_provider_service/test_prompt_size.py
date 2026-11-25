"""
Prompt size stays bounded as a conversation grows (LRN-13).

Before: the history summary previewed EVERY turn older than the last five, so
a 500-message conversation sent ~4x the prompt of a 10-message one.
"""

import pytest

from services.ai_provider_service import StudyAssistant

PROVIDER = {
    "name": "test", "base_url": "http://x", "api_key": "k",
    "text_model": "m", "vision_model": "v", "supports_vision": False,
}


def _history(n, size=300):
    return [
        {"role": "user" if i % 2 == 0 else "assistant", "content": f"turn {i} " + "y" * size}
        for i in range(n)
    ]


def _working(n):
    return StudyAssistant(PROVIDER, _history(n)).get_working_messages()


def _chars(messages):
    return sum(len(m["content"]) for m in messages)


def test_prompt_size_is_bounded_for_very_long_conversations():
    short, long_, huge = _chars(_working(12)), _chars(_working(500)), _chars(_working(5000))

    assert long_ == pytest.approx(huge, rel=0.02)   # flat once the summary window is full
    assert long_ < 2.5 * short                       # and not meaningfully bigger than a short chat


def test_summary_is_not_larger_than_the_unsummarised_window():
    unsummarised = _chars(StudyAssistant(PROVIDER, _history(10)).get_working_messages())
    summarised = _chars(_working(500))

    assert summarised < 2 * unsummarised


def test_summary_keeps_the_most_recent_turns_verbatim_and_notes_omissions():
    messages = _working(500)

    system, recent = messages[0], messages[1:]
    assert system["role"] == "system"
    assert len(recent) == 5
    assert [m["content"].split(" y")[0] for m in recent] == [f"turn {i}" for i in range(495, 500)]
    assert "earlier messages not shown" in system["content"]


def test_summary_previews_only_the_turns_just_before_the_recent_window():
    system = _working(500)[0]["content"]

    assert "turn 0 " not in system          # ancient history is counted, not replayed
    assert "turn 494" in system             # the turn right before the verbatim window is


def test_summary_respects_its_character_budget():
    huge_previews = [
        {"role": "user" if i % 2 == 0 else "assistant", "content": "z" * 5000}
        for i in range(200)
    ]

    system = StudyAssistant(PROVIDER, huge_previews).get_working_messages()[0]["content"]

    assert len(system) <= StudyAssistant.SUMMARY_MAX_CHARS + 200  # budget + header/omitted note


def test_short_conversations_are_untouched():
    msgs = _working(8)

    assert len(msgs) == 8 and all(m["role"] in ("user", "assistant") for m in msgs)
