"""Staff accounts are not students: they must not appear in student rankings."""
import pytest

pytestmark = pytest.mark.integration


@pytest.mark.parametrize("url,key", [
    ("/student/search/users/top-contributors", "top_contributors"),
    ("/student/leaderboard/global", None),
])
def test_staff_are_left_out(client, make_user, auth_headers, url, key):
    student = make_user(status="approved", reputation=10)
    staff = make_user(role="admin", status="approved", reputation=999)
    resp = client.get(url, headers=auth_headers(student))
    assert resp.status_code == 200
    body = resp.get_data(as_text=True)
    assert student.username in body
    assert staff.username not in body
