"""
Attachments stay available to the model on later turns (LRN-12).

Before: the stored user turn kept only the typed text, so a follow-up such as
"what was on page 2?" reached the model with neither the file nor its name.
"""

from services.ai_provider_service import StudyAssistant

PROVIDER = {
    "name": "test", "base_url": "http://x", "api_key": "k",
    "text_model": "m", "vision_model": "v", "supports_vision": False,
}


def _turn(content, files=None, role="user"):
    msg = {"role": role, "content": content, "timestamp": "2024-01-01T00:00:00"}
    if files is not None:
        msg["context_files"] = files
    return msg


def _working(history):
    return StudyAssistant(PROVIDER, history).get_working_messages()


def test_a_follow_up_sees_the_text_of_the_file_sent_earlier():
    out = _working([
        _turn("summarise this", [{"filename": "notes.txt", "text": "PAGE TWO: mitochondria"}]),
        _turn("It is about cells.", role="assistant"),
    ])

    assert "notes.txt" in out[0]["content"]
    assert "PAGE TWO: mitochondria" in out[0]["content"]
    assert out[0]["content"].startswith("summarise this")


def test_only_role_and_content_are_sent_to_the_provider():
    out = _working([_turn("q", [{"filename": "a.txt", "text": "x"}])])

    assert set(out[0]) == {"role", "content"}


def test_images_are_noted_by_name_not_replayed():
    out = _working([_turn("what is this?", [{"filename": "chart.png"}])])

    assert "chart.png" in out[0]["content"]
    assert "not shown again" in out[0]["content"]


def test_only_the_newest_attachment_turns_get_text_back_older_ones_are_named():
    history = []
    for i in range(4):
        history.append(_turn(f"q{i}", [{"filename": f"f{i}.txt", "text": f"BODY{i}"}]))
        history.append(_turn(f"a{i}", role="assistant"))
    out = [m["content"] for m in _working(history)]
    joined = "\n".join(out)

    assert "BODY3" in joined and "BODY2" in joined          # newest two turns
    assert "BODY1" not in joined and "BODY0" not in joined  # older: not replayed...
    assert "f1.txt" in joined and "f0.txt" in joined        # ...but not forgotten


def test_replayed_text_is_bounded_in_total():
    big = "z" * 3000
    out = _working([_turn("q", [{"filename": f"f{i}.txt", "text": big} for i in range(3)])])

    assert len(out[0]["content"]) < StudyAssistant.FILE_REPLAY_TOTAL_CHARS + 600
    assert "shortened" in out[0]["content"]


def test_plain_conversations_are_unchanged():
    history = [_turn("hello"), _turn("hi there", role="assistant")]

    assert _working(history) == [
        {"role": "user", "content": "hello"},
        {"role": "assistant", "content": "hi there"},
    ]


def test_the_stored_history_is_not_mutated_by_replay():
    history = [_turn("q", [{"filename": "a.txt", "text": "BODY"}])]
    _working(history)

    assert history[0]["content"] == "q"
