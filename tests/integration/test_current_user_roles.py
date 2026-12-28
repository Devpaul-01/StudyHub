"""Staff must be able to load their own account, or the SPA cannot sign them in."""
import pytest

pytestmark = pytest.mark.integration


@pytest.mark.parametrize("role", ["student", "admin", "moderator", "system"])
def test_every_role_can_load_itself(client, make_user, auth_headers, role):
    user = make_user(role=role, status="approved")
    resp = client.get("/student/users/me", headers=auth_headers(user))
    assert resp.status_code == 200
    assert resp.get_json()["data"]["user"]["role"] == role
