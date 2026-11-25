import pytest

from services.message_validation import (
    MessageValidationError,
    validate_body,
    validate_client_temp_id,
    validate_resources,
)

GOOD = {
    "id": "abc123", "type": "image", "filename": "a.png", "size": 10,
    "url": "https://res.cloudinary.com/demo/image/upload/v1/a.png",
    "cloudinary_public_id": "folder/a",
}


def test_valid_resource_roundtrips_and_drops_unknown_keys():
    out = validate_resources([{**GOOD, "onerror": "alert(1)"}])
    assert out == [GOOD]


@pytest.mark.parametrize("url", [
    'x" onerror="alert(1)',
    "javascript:alert(1)",
    "http://res.cloudinary.com/demo/a.png",
    "https://evil.example.com/a.png",
    'https://res.cloudinary.com/demo/a.png" onerror="x',
    "data:text/html;base64,AAAA",
])
def test_rejects_hostile_urls(url):
    with pytest.raises(MessageValidationError):
        validate_resources([{**GOOD, "url": url}])


def test_rejects_bad_shapes():
    for bad in ("string", [1], [{**GOOD, "type": "exe"}],
                [{**GOOD, "size": -1}], [GOOD] * 11,
                [{**GOOD, "filename": "x" * 300}]):
        with pytest.raises(MessageValidationError):
            validate_resources(bad)


def test_empty_resources_ok():
    assert validate_resources(None) == [] and validate_resources([]) == []


def test_client_temp_id():
    assert validate_client_temp_id(None) is None
    assert validate_client_temp_id("temp_1-a") == "temp_1-a"
    for bad in ('t" onmouseover="x', "a" * 65, 5, "has space"):
        with pytest.raises(MessageValidationError):
            validate_client_temp_id(bad)


def test_body_trims_strips_controls_and_keeps_special_characters():
    assert validate_body("  Tom & Jerry <3 a < b \x00 ") == "Tom & Jerry <3 a < b"
    assert validate_body(None) == ""
    with pytest.raises(MessageValidationError):
        validate_body("x" * 5001)
    with pytest.raises(MessageValidationError):
        validate_body(123)
