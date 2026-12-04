import pytest

from services import post_validation as v


def test_title_rules():
    assert v.clean_title("  Hello world  ") == "Hello world"
    for bad in ("", "   ", None, "abcd", "x" * 201):
        with pytest.raises(v.ValidationError):
            v.clean_title(bad)
    for bad in (123, [], {}):
        with pytest.raises(v.ValidationError):
            v.clean_title(bad)
    assert v.clean_title("", required=False) == ""


def test_text_rules():
    assert v.clean_text(None) == ""
    assert v.clean_text(" hi ") == "hi"
    with pytest.raises(v.ValidationError):
        v.clean_text(5)
    with pytest.raises(v.ValidationError):
        v.clean_text("x" * (v.POST_TEXT_MAX + 1))
    with pytest.raises(v.ValidationError):
        v.clean_text("", required=True)


def test_post_type():
    assert v.clean_post_type(None) == "discussion"
    assert v.clean_post_type("question") == "question"
    with pytest.raises(v.ValidationError):
        v.clean_post_type("nope")
    with pytest.raises(v.ValidationError):
        v.clean_post_type(["question"])  # unhashable-safe


def test_tags_normalised():
    assert v.clean_tags(["Python", " python ", "ML  Ops", 123, None, {"a": 1}, "", "x" * 31]) == ["python", "ml ops"]
    assert len(v.clean_tags([f"t{i}" for i in range(20)])) == v.MAX_TAGS
    assert v.clean_tags("python") == []
    assert v.clean_tags(None) == []


@pytest.mark.parametrize("url,ok", [
    ("https://res.cloudinary.com/demo/image/upload/a.png", True),
    ("https://cloudinary.com/a.png", True),
    ("/static/upload/a.png", True),
    ("javascript:alert(1)", False),
    ("http://res.cloudinary.com/a.png", False),
    ("https://evil.com/a.png", False),
    ("https://res.cloudinary.com.evil.com/a.png", False),
    ("https://user:pw@res.cloudinary.com/a.png", False),
    ("//res.cloudinary.com/a.png", False),
    ("/static/../etc/passwd", False),
    ("data:image/png;base64,AAAA", False),
    ("", False), (None, False), (5, False),
])
def test_resource_url_allowlist(url, ok):
    assert v.is_allowed_resource_url(url) is ok


def test_resource_url_extra_hosts_env(monkeypatch):
    assert not v.is_allowed_resource_url("https://files.example.com/a.png")
    monkeypatch.setenv("POST_RESOURCE_ALLOWED_HOSTS", "files.example.com")
    assert v.is_allowed_resource_url("https://files.example.com/a.png")


def test_clean_resources():
    out = v.clean_resources([
        {"url": "https://res.cloudinary.com/a.png", "type": "bogus", "filename": "x" * 400},
        "https://res.cloudinary.com/legacy.pdf",
    ])
    assert out[0]["type"] == "document" and len(out[0]["filename"]) == v.FILENAME_MAX
    assert out[1] == {"url": "https://res.cloudinary.com/legacy.pdf", "type": "document", "filename": "file"}
    assert v.clean_resources(None) == []
    for bad in ("x", [{"nourl": 1}], [{"url": "javascript:alert(1)"}], [5],
                [{"url": "https://res.cloudinary.com/a.png"}] * (v.MAX_RESOURCES + 1)):
        with pytest.raises(v.ValidationError):
            v.clean_resources(bad)


def test_thread_settings():
    assert v.clean_thread_settings({})["max_members"] == 10
    assert v.clean_thread_settings({"max_members": None})["max_members"] == 10   # UI sends null when blank
    for bad in ({"max_members": -5}, {"max_members": 1}, {"max_members": 51}, {"max_members": "9"},
                {"max_members": True}, {"thread_title": 5}, {"thread_title": "x" * 201},
                {"thread_description": "x" * 1001}, {"requires_approval": "yes"}):
        with pytest.raises(v.ValidationError):
            v.clean_thread_settings(bad)
