"""
Contract test between the admin panel's JavaScript and the Flask routes.

The admin page once called `/student/admin/...` (the shared `api` client
prefixes every path with /student) while the routes live at `/admin/...`,
so every admin card failed with a 404 and no test noticed, because the
route tests call the URLs directly. This test reads the URLs out of the
JavaScript and checks that each one resolves to a registered route with
the right HTTP method.
"""

import re
from pathlib import Path

import pytest
from werkzeug.exceptions import MethodNotAllowed, NotFound

pytestmark = pytest.mark.integration

ADMIN_JS = Path(__file__).resolve().parents[2] / "static" / "js" / "admin" / "admin.init.js"

_CALL = re.compile(r"rootApi\.(get|post)\(\s*([`'\"])(?P<url>.+?)\2", re.S)


def _admin_calls():
    source = ADMIN_JS.read_text()
    calls = []
    for match in _CALL.finditer(source):
        url = match.group("url").split("?")[0]
        url = re.sub(r"\$\{[^}]+\}", "1", url)
        calls.append((match.group(1).upper(), url))
    return calls


def test_admin_js_uses_the_root_client_only():
    source = ADMIN_JS.read_text()
    assert not re.search(r"(?<![A-Za-z])api\.(get|post|put|delete)\(", source), (
        "admin.init.js must use rootApi; the shared `api` client prefixes /student"
    )


def test_admin_js_calls_are_discovered():
    assert len(_admin_calls()) >= 6


def test_every_admin_js_url_resolves_to_a_route(app):
    adapter = app.url_map.bind("localhost")
    for method, url in _admin_calls():
        try:
            adapter.match(url, method=method)
        except NotFound:
            pytest.fail(f"{method} {url} (from admin.init.js) matches no registered route")
        except MethodNotAllowed:
            pytest.fail(f"{method} {url} (from admin.init.js) exists but not for {method}")


def test_admin_js_surfaces_server_errors_instead_of_alert():
    """rootApi throws with the server message; the page must show it (and
    must not fall back to blocking alert() dialogs)."""
    source = ADMIN_JS.read_text()
    assert "alert(" not in source
    assert "function errorText" in source
    assert source.count("errorText(error") >= 6
