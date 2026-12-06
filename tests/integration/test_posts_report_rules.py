"""Report input rules (audit F-26); the single-pending-per-reporter rule is enforced upstream."""
import pytest
from extensions import db
from models import PostReport

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_cannot_report_own_post(client, make_user, make_post, H):
    a = make_user()
    post = make_post(a)
    db.session.commit()
    r = client.post(f"{P}/posts/{post.id}/report", json={"reason": "spam"}, headers=H(a))
    assert r.status_code == 400 and PostReport.query.count() == 0


def test_report_validation(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    for body in ({"reason": "nope"}, {"reason": 5}, {"reason": "spam", "description": 3},
                 {"reason": "spam", "description": "x" * 2001}):
        assert client.post(f"{P}/posts/{post.id}/report", json=body, headers=H(b)).status_code == 400, body
    r = client.post(f"{P}/posts/{post.id}/report", data=b"[]", headers={**H(b), "Content-Type": "application/json"})
    assert r.status_code == 400
    assert client.post(f"{P}/posts/999999/report", json={"reason": "spam"}, headers=H(b)).status_code == 404
    assert PostReport.query.count() == 0


def test_valid_report_and_duplicate_pending(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    assert client.post(f"{P}/posts/{post.id}/report", json={"reason": "spam", "description": "ads"}, headers=H(b)).status_code == 200
    assert client.post(f"{P}/posts/{post.id}/report", json={"reason": "spam"}, headers=H(b)).status_code == 409
