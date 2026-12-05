"""Feed keyset pagination: stable, no duplicates/skips for every ordering (audit F-06, F-29)."""
import base64
import datetime

import pytest
from extensions import db

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def _walk(client, H, user, qs="", limit=2):
    seen, cursor = [], None
    for _ in range(50):
        url = f"{P}/posts/feed?limit={limit}{qs}" + (f"&cursor={cursor}" if cursor else "")
        body = client.get(url, headers=H(user)).get_json()["data"]
        seen += [p["title"] for p in body["posts"]]
        cursor = body["next_cursor"]
        if not body["has_more"]:
            break
    return seen


def test_trending_pages_cover_everything_exactly_once(client, make_user, make_post, H):
    u = make_user()
    now = datetime.datetime.utcnow()
    for i, likes in enumerate([100, 50, 40, 30, 20]):
        make_post(u, title=f"p{i+1}", positive_reactions_count=likes,
                  posted_at=now - datetime.timedelta(hours=10 - i))
    db.session.commit()
    assert _walk(client, H, u, "&filter=trending") == ["p1", "p2", "p3", "p4", "p5"]


def test_trending_ties_are_broken_deterministically(client, make_user, make_post, H):
    u = make_user()
    now = datetime.datetime.utcnow()
    for i in range(7):  # identical score AND identical timestamp
        make_post(u, title=f"t{i}", positive_reactions_count=5, posted_at=now)
    db.session.commit()
    seen = _walk(client, H, u, "&filter=trending", limit=3)
    assert len(seen) == 7 and len(set(seen)) == 7


def test_recent_feed_with_identical_timestamps_loses_nothing(client, make_user, make_post, H):
    u = make_user()
    ts = datetime.datetime.utcnow()
    for i in range(9):
        make_post(u, title=f"r{i}", posted_at=ts)
    db.session.commit()
    seen = _walk(client, H, u, "", limit=4)
    assert len(seen) == 9 and len(set(seen)) == 9


@pytest.mark.parametrize("flt", ["all", "unsolved", "connections", "department"])
def test_each_filter_paginates_without_duplicates(client, make_user, make_post, make_connection, make_student_profile, H, flt):
    u, other = make_user(), make_user()
    make_student_profile(u, department="CS")
    make_connection(u, other, status="accepted")
    now = datetime.datetime.utcnow()
    for i in range(6):
        make_post(other, title=f"x{i}", post_type="question", department="CS",
                  posted_at=now - datetime.timedelta(minutes=i))
    db.session.commit()
    seen = _walk(client, H, u, f"&filter={flt}", limit=2)
    assert len(seen) == len(set(seen)) == 6


def test_invalid_cursor_is_a_400(client, make_user, H):
    u = make_user()
    db.session.commit()
    for bad in ("not-a-cursor", base64.urlsafe_b64encode(b"not json").decode(),
                base64.urlsafe_b64encode(b'{"t":"x"}').decode()):
        r = client.get(f"{P}/posts/feed?cursor={bad}", headers=H(u))
        assert r.status_code == 400, bad


def test_legacy_timestamp_cursor_still_works_for_recent_feed(client, make_user, make_post, H):
    u = make_user()
    now = datetime.datetime.utcnow()
    for i in range(3):
        make_post(u, title=f"l{i}", posted_at=now - datetime.timedelta(hours=i))
    db.session.commit()
    legacy = base64.urlsafe_b64encode((now - datetime.timedelta(minutes=30)).isoformat().encode()).decode()
    body = client.get(f"{P}/posts/feed?cursor={legacy}", headers=H(u)).get_json()["data"]
    assert [p["title"] for p in body["posts"]] == ["l1", "l2"]


def test_department_filter_without_profile_department_is_empty(client, make_user, make_post, H):
    u, other = make_user(), make_user()
    make_post(other, title="no-dept", department=None)
    make_post(other, title="cs", department="CS")
    db.session.commit()
    body = client.get(f"{P}/posts/feed?filter=department", headers=H(u)).get_json()["data"]
    assert body["posts"] == [] and body["has_more"] is False
