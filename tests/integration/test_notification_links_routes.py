"""
Every link a notification can carry resolves to a real route of the full app
(audit NOTIF-10: /help-request/<id> and /student/badges/ were never routes).
"""
import pytest
from werkzeug.exceptions import NotFound

pytestmark = pytest.mark.integration

LINKS = (
    "/student/posts/view/1",
    "/student/threads/view/1",
    "/student/connections/help/1",
    "/student/profile/view/some_user",
    "/student/profile/homepage",
)


@pytest.mark.parametrize("path", LINKS)
def test_link_matches_a_registered_route(app, path):
    try:
        app.url_map.bind("localhost").match(path, method="GET")
    except NotFound:
        pytest.fail(f"{path} is not a registered route")


@pytest.mark.parametrize("path", ("/help-request/1", "/student/badges/"))
def test_the_old_broken_targets_really_were_not_routes(app, path):
    """Documents why those hard-coded links were removed."""
    with pytest.raises(NotFound):
        app.url_map.bind("localhost").match(path, method="GET")
