"""Listing endpoints clamp page/per_page (audit F-18)."""
import pytest
from extensions import db

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


@pytest.fixture
def seeded(make_user, make_post):
    u = make_user()
    for i in range(70):
        make_post(u, title=f"title {i:03d}", post_type="question", tags=["alpha"], department="CS")
    db.session.commit()
    return u


@pytest.mark.parametrize("path", [
    "/posts/by-type?post_type=question",
    "/posts/by-status?status=all",
    "/posts/tags/alpha",
])
def test_per_page_is_capped(client, seeded, H, path):
    sep = "&" if "?" in path else "?"
    body = client.get(f"{P}{path}{sep}per_page=5000", headers=H(seeded)).get_json()["data"]
    assert len(body["posts"]) == 50                      # capped at 50, not 70
    body = client.get(f"{P}{path}{sep}per_page=0", headers=H(seeded)).get_json()["data"]
    assert len(body["posts"]) == 20                      # falls back to the default
    body = client.get(f"{P}{path}{sep}per_page=-3&page=-1", headers=H(seeded)).get_json()["data"]
    assert len(body["posts"]) >= 1                       # clamped, not an error
    r = client.get(f"{P}{path}{sep}per_page=abc&page=xyz", headers=H(seeded))
    assert r.status_code == 200
