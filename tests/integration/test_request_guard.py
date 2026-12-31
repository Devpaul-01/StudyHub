"""Hostile request shapes are a 400 for the caller, never a 500."""
import pytest

PROFILE = "/student/profile"


@pytest.fixture
def signed_in(make_user, auth_headers, db_session):
    user = make_user()
    db_session.commit()
    return auth_headers(user)


@pytest.mark.parametrize("body", ['"x"', "[]", "[1]", "5", "true"])
def test_non_object_json_body_is_rejected(client, signed_in, body):
    res = client.post(f"{PROFILE}/fcm-token", data=body, content_type="application/json", headers=signed_in)
    assert res.status_code == 400
    assert "JSON object" in res.get_json()["message"]


def test_nul_in_a_nested_body_value_is_rejected(client, signed_in):
    res = client.post("/student/posts/bookmarks/folders", json={"name": "a\x00b"}, headers=signed_in)
    assert res.status_code == 400


@pytest.mark.parametrize("url", [
    "/student/messages/search?q=%00",
    "/student/profile/a%00b",
])
def test_unusable_addresses_are_rejected(client, signed_in, url):
    assert client.get(url, headers=signed_in).status_code == 400


@pytest.mark.parametrize("url", [
    f"/student/posts/my-posts?page={2**63}",
    f"/student/posts/by-status?offset={2**63}",
    f"/student/posts/1/comments?page={2**63}",
])
def test_absurd_paging_numbers_are_clamped(client, signed_in, url):
    assert client.get(url, headers=signed_in).status_code in (200, 404)


def test_ordinary_requests_are_untouched(client, signed_in):
    assert client.get("/student/posts/my-posts?page=2&per_page=10", headers=signed_in).status_code == 200
    # A long number in a free-text search is text, not a page number.
    assert client.get("/student/messages/search?q=99999999999999999999", headers=signed_in).status_code == 200


@pytest.mark.parametrize("method, url, kwargs", [
    ("put", "/student/learnora/api/conversation/1/title", {}),
    ("put", "/student/learnora/api/conversation/1/title", {"json": {"title": None}}),
    ("post", f"{PROFILE}/fcm-token", {"json": {"token": 1}}),
    ("post", f"{PROFILE}/notifications/mark-all-read", {"json": {"type": 1}}),
])
def test_missing_or_wrongly_typed_fields_are_not_server_errors(
    client, signed_in, csrf_headers, method, url, kwargs,
):
    headers = {**signed_in, **csrf_headers(client)}
    assert getattr(client, method)(url, headers=headers, **kwargs).status_code == 400
