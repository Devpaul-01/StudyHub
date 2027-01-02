"""Shared media: per-viewer visibility, consistent counts, validated params (MSG-14)."""
import pytest

IMG = {"type": "image", "url": "https://res.cloudinary.com/demo/image/upload/a.png", "filename": "a.png"}
DOC = {"type": "document", "url": "https://res.cloudinary.com/demo/raw/upload/a.pdf", "filename": "a.pdf"}


@pytest.fixture
def pair(db_session, make_user, make_connection, make_message):
    a, b = make_user(), make_user()
    make_connection(a, b, status="accepted")
    make_message(a, b, body="pic", resources=[IMG])
    make_message(b, a, body="doc and pic", resources=[DOC, IMG])
    make_message(a, b, body="text only")
    make_message(a, b, body="empty list", resources=[])
    db_session.commit()
    return a, b


def _get(client, headers, partner, suffix="", **params):
    return client.get(f"/student/messages/shared-media/{partner}{suffix}", headers=headers, query_string=params)


def test_totals_count_only_messages_with_attachments_and_match_the_count_endpoint(client, pair, auth_headers):
    a, b = pair
    data = _get(client, auth_headers(a), b.id).get_json()["data"]
    assert data["pagination"]["total"] == 2                  # not 4 (text-only/[] rows excluded)
    assert data["counts"] == {"images": 2, "videos": 0, "documents": 1, "links": 0, "total": 3}
    count = _get(client, auth_headers(a), b.id, "/count").get_json()["data"]["counts"]
    assert count == data["counts"]
    assert len(data["media"]) == 3


def test_type_filter_and_validation(client, pair, auth_headers):
    a, b = pair
    only_docs = _get(client, auth_headers(a), b.id, type="documents").get_json()["data"]
    assert [m["type"] for m in only_docs["media"]] == ["documents"]
    for params in ({"type": "bogus"}, {"limit": "abc"}, {"page": 0}, {"limit": -5}):
        assert _get(client, auth_headers(a), b.id, **params).status_code == 422


def test_partner_clearing_their_chat_does_not_empty_my_gallery(client, pair, auth_headers, csrf_headers):
    a, b = pair
    r = client.delete(f"/student/messages/clear/{b.id}", headers={**auth_headers(a), **csrf_headers(client)})
    assert r.status_code == 200
    mine = _get(client, auth_headers(a), b.id).get_json()["data"]
    theirs = _get(client, auth_headers(b), a.id).get_json()["data"]
    assert mine["counts"]["total"] == 0          # I cleared my own view
    assert theirs["counts"]["total"] == 3        # the partner's gallery is untouched


def test_disconnected_users_are_refused(client, make_user, auth_headers):
    a, b = make_user(), make_user()
    assert _get(client, auth_headers(a), b.id).status_code == 403


def test_messages_saved_with_a_json_null_attachment_list_do_not_break_the_gallery(client, pair, auth_headers, db_session, make_message):
    """The send paths store JSON null for "no attachments"; PostgreSQL refuses to take the length of that."""
    a, b = pair
    make_message(a, b, body="sent with no attachments", resources=None)
    db_session.commit()
    for suffix in ("", "/count"):
        response = _get(client, auth_headers(a), b.id, suffix)
        assert response.status_code == 200
        assert response.get_json()["data"]["counts"]["total"] == 3


def test_links_typed_in_a_message_are_listed_and_counted(client, pair, auth_headers, db_session, make_message):
    a, b = pair
    make_message(a, b, body="read https://example.org/paper, then (http://example.org/b).", resources=None)
    db_session.commit()
    data = _get(client, auth_headers(a), b.id, type="links").get_json()["data"]
    assert sorted(m["url"] for m in data["media"]) == ["http://example.org/b", "https://example.org/paper"]
    assert data["counts"]["links"] == 2
    assert data["counts"]["total"] == 5
