"""Tag ranking: one bounded, cached aggregate that bad data cannot break (audit F-16)."""
import pytest
from extensions import db

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


@pytest.fixture(autouse=True)
def _no_stale_cache(monkeypatch):
    """Cache is Redis-backed and fail-open in tests; make sure nothing leaks between tests."""
    import services.cache_service as cs
    monkeypatch.setattr(cs, "get", lambda key: None, raising=False)
    monkeypatch.setattr(cs, "set", lambda *a, **k: None, raising=False)


def _seed(make_post, user):
    make_post(user, tags=["python", "ml"])
    make_post(user, tags=["Python", " ML ", "stats"])
    make_post(user, tags=["python"])
    make_post(user, tags=None)
    db.session.commit()


def test_popular_tags_are_counted_case_insensitively(client, make_user, make_post, H):
    u = make_user()
    _seed(make_post, u)
    body = client.get(f"{P}/search/tags/popular?limit=10").get_json()["data"]
    detail = {d["tag"]: d["count"] for d in body["detailed"]}
    assert detail == {"python": 3, "ml": 2, "stats": 1}
    assert body["popular_tags"][0] == "python"


def test_authenticated_tags_endpoint_ranks_by_count(client, make_user, make_post, H):
    u, other = make_user(), make_user()
    _seed(make_post, other)
    body = client.get(f"{P}/posts/tags", headers=H(u)).get_json()
    assert body["data"]["python"] == 3 and body["data"]["ml"] == 2
    assert [(t["tag"], t["count"]) for t in body["ranked"][:2]] == [("python", 3), ("ml", 2)]


def test_users_own_tags_are_listed_first(client, make_user, make_post, H):
    u, other = make_user(), make_user()
    _seed(make_post, other)
    make_post(u, tags=["rare"])
    db.session.commit()
    ranked = client.get(f"{P}/posts/tags", headers=H(u)).get_json()["ranked"]
    assert ranked[0]["tag"] == "rare"


def test_non_string_tags_cannot_break_either_endpoint(client, make_user, make_post, H):
    u = make_user()
    make_post(u, tags=[123, {"a": 1}, None, "valid"])
    bad = make_post(u)
    db.session.commit()
    # a legacy row whose tags column isn't a list at all (can't be set via the ORM)
    db.session.execute(db.text("UPDATE posts SET tags = :v WHERE id = :i"), {"v": '"not-a-list"', "i": bad.id})
    db.session.commit()
    r1 = client.get(f"{P}/posts/tags", headers=H(u))
    r2 = client.get(f"{P}/search/tags/popular")
    assert r1.status_code == 200 and r2.status_code == 200
    assert "valid" in r1.get_json()["data"]
    assert [d["tag"] for d in r2.get_json()["data"]["detailed"]] == ["valid"]


def test_limit_is_clamped(client, make_user, make_post, H):
    u = make_user()
    _seed(make_post, u)
    assert len(client.get(f"{P}/search/tags/popular?limit=1").get_json()["data"]["detailed"]) == 1
    assert client.get(f"{P}/search/tags/popular?limit=-5").status_code == 200
    assert client.get(f"{P}/search/tags/popular?limit=0").status_code == 200


def test_python_fallback_matches_sql(make_user, make_post):
    from services.post_service import _popular_tags_from_rows
    rows = [(["Python", "ml"],), (["python", 5],), (None,), ("bad",)]
    assert dict(_popular_tags_from_rows(rows)) == {"python": 2, "ml": 1}
