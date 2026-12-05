"""Authenticated post read routes use per-user rate-limit buckets (audit F-05)."""
import pytest
from extensions import db

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_one_users_feed_traffic_does_not_throttle_another_user_on_the_same_ip(client, make_user, H):
    a, b = make_user(), make_user()
    db.session.commit()
    statuses = [client.get(f"{P}/posts/feed", headers=H(a)).status_code for _ in range(310)]   # PUBLIC_READ: 300/min
    assert 429 in statuses                                           # A really is limited
    assert client.get(f"{P}/posts/feed", headers=H(b)).status_code == 200   # B (same IP) is not
