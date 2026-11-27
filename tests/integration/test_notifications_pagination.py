"""
GET /profile/notifications/all pages with a cursor (audit NOTIF-14). It used to
return the newest 500 and silently drop the rest, while unread_count still
counted them.
"""
import datetime

import pytest

pytestmark = pytest.mark.integration

URL = "/student/profile/notifications/all"


def _walk(client, headers, query="", page_size=None):
    """Follow next_cursor to the end; returns ids in the order served."""
    ids, cursor, pages = [], None, 0
    while True:
        params = []
        if page_size:
            params.append(f"limit={page_size}")
        if cursor:
            params.append(f"before_id={cursor}")
        if query:
            params.append(query)
        data = client.get(f"{URL}?{'&'.join(params)}", headers=headers).get_json()["data"]
        ids.extend(n["id"] for n in data["notifications"])
        pages += 1
        if not data["has_more"]:
            assert data["next_cursor"] is None
            return ids, pages
        cursor = data["next_cursor"]
        assert pages < 100, "cursor never terminates"


def test_every_notification_is_reachable_across_pages(client, make_user, make_notification, auth_headers):
    """505 rows: nothing is dropped, nothing repeats, newest first."""
    user = make_user(status="approved")
    base = datetime.datetime(2026, 1, 1)
    created = [
        make_notification(user, title=f"n{i}", created_at=base + datetime.timedelta(minutes=i)).id
        for i in range(505)
    ]
    ids, pages = _walk(client, auth_headers(user), page_size=100)
    assert ids == list(reversed(created))
    assert pages == 6


def test_default_page_size_is_50_and_reports_more(client, make_user, make_notification, auth_headers):
    user = make_user(status="approved")
    for i in range(60):
        make_notification(user, title=f"n{i}")
    data = client.get(URL, headers=auth_headers(user)).get_json()["data"]
    assert data["count"] == 50 and data["has_more"] is True and data["next_cursor"]
    assert data["unread_count"] == 60


def test_exactly_one_page_has_no_more(client, make_user, make_notification, auth_headers):
    user = make_user(status="approved")
    for i in range(50):
        make_notification(user)
    data = client.get(URL, headers=auth_headers(user)).get_json()["data"]
    assert data["count"] == 50 and data["has_more"] is False and data["next_cursor"] is None


def test_rows_with_identical_timestamps_are_neither_skipped_nor_repeated(
    client, make_user, make_notification, auth_headers
):
    user = make_user(status="approved")
    same = datetime.datetime(2026, 5, 5, 12, 0, 0)
    created = [make_notification(user, created_at=same).id for _ in range(25)]
    ids, _ = _walk(client, auth_headers(user), page_size=7)
    assert sorted(ids) == sorted(created) and len(set(ids)) == 25


def test_filters_apply_across_pages(client, make_user, make_notification, auth_headers):
    user = make_user(status="approved")
    for i in range(30):
        make_notification(user, notification_type="like" if i % 2 else "badge_earned")
    ids, _ = _walk(client, auth_headers(user), query="type=badges", page_size=4)
    assert len(ids) == 15


def test_limit_is_clamped_and_validated(client, make_user, make_notification, auth_headers):
    user = make_user(status="approved")
    for _ in range(120):
        make_notification(user)
    headers = auth_headers(user)
    assert client.get(f"{URL}?limit=1000", headers=headers).get_json()["data"]["count"] == 100
    assert client.get(f"{URL}?limit=0", headers=headers).status_code == 400
    assert client.get(f"{URL}?limit=abc", headers=headers).status_code == 400
    assert client.get(f"{URL}?before_id=abc", headers=headers).status_code == 400


def test_cursor_of_another_users_notification_is_rejected(client, make_user, make_notification, auth_headers):
    me, other = make_user(status="approved"), make_user(status="approved")
    theirs = make_notification(other)
    make_notification(me)
    assert client.get(f"{URL}?before_id={theirs.id}", headers=auth_headers(me)).status_code == 400
