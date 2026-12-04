"""The notification routes and openapi.yml must describe the same API (audit NOTIF-20/21)."""
import re

import pytest
import yaml

PREFIX = "/student/profile/notifications"


def _flask_routes(app):
    routes = {}
    for rule in app.url_map.iter_rules():
        if ".student_notifications." not in rule.endpoint:
            continue
        path = re.sub(r"<(?:\w+:)?(\w+)>", r"{\1}", rule.rule)
        routes.setdefault(path, set()).update(m.lower() for m in rule.methods - {"HEAD", "OPTIONS"})
    return routes


@pytest.fixture(scope="module")
def spec():
    with open("openapi.yml") as fh:
        return yaml.safe_load(fh)["paths"]


def test_every_notification_route_is_documented_with_the_same_methods(app, spec):
    problems = []
    for path, methods in _flask_routes(app).items():
        documented = {m for m in spec.get(path, {}) if m in {"get", "post", "put", "patch", "delete"}}
        if documented != methods:
            problems.append(f"{path}: code={sorted(methods)} spec={sorted(documented)}")
    assert not problems, "\n".join(problems)


def test_no_documented_notification_route_is_missing_from_the_code(app, spec):
    real = _flask_routes(app)
    stale = [p for p in spec if p.startswith(PREFIX) and p not in real]
    assert not stale, f"documented but not implemented: {stale}"


def test_the_removed_get_settings_endpoint_is_not_documented(spec):
    assert "get" not in spec[f"{PREFIX}/settings"]
