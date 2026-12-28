"""
Every link a notification can carry must be handled by the React app
(audit NOTIF-10: /help-request/<id> and /student/badges/ were never routes).
Stored links use the old server paths, which the SPA redirects.
"""
import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

FEATURES = Path(__file__).resolve().parents[2] / "frontend" / "src" / "features"

LINKS = (
    "/student/posts/view/1",
    "/student/threads/view/1",
    "/student/connections/help/1",
    "/student/profile/view/some_user",
    "/student/profile/homepage",
)


def _redirect_patterns():
    sources = [p.read_text(encoding="utf-8") for p in FEATURES.glob("*/feature.ts")]
    return [m for s in sources for m in re.findall(r"from: '([^']+)'", s)]


@pytest.mark.parametrize("path", LINKS)
def test_link_is_redirected_by_the_spa(path):
    regexes = [re.sub(r":\w+", "[^/]+", p) for p in _redirect_patterns()]
    assert any(re.fullmatch(r, path) for r in regexes), f"{path} has no SPA route"
