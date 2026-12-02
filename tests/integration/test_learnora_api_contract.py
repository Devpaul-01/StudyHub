"""
Keeps openapi.yml honest about the Learnora endpoints (LRN-27).

The spec had drifted from the code (wrong request encodings, response shapes,
a `page` parameter that does not exist). A full schema validator would add a
dependency, so this checks the parts that drift cheaply: that the set of
Learnora paths and HTTP methods in the spec equals the set the app serves, and
that the documented `done` event fields are the ones the route really emits.
"""
import re
from pathlib import Path

import pytest

SPEC = Path(__file__).resolve().parents[2] / "openapi.yml"
PREFIX = "/student/learnora/api"
HTTP_METHODS = {"get", "post", "put", "patch", "delete"}


def _spec_operations():
    """{(path, METHOD)} for the Learnora paths, read straight from the YAML text."""
    ops, path = set(), None
    for line in SPEC.read_text().splitlines():
        m = re.match(r"^  (/\S+):\s*$", line)
        if m:
            path = m.group(1)
            continue
        if path and path.startswith(PREFIX):
            m = re.match(r"^    ([a-z]+):\s*$", line)
            if m and m.group(1) in HTTP_METHODS:
                ops.add((path, m.group(1).upper()))
        if re.match(r"^\S", line) and not line.startswith("paths"):
            path = None
    return ops


def _app_operations(app):
    ops = set()
    for rule in app.url_map.iter_rules():
        if not rule.rule.startswith(PREFIX):
            continue
        path = re.sub(r"<(?:[a-z_]+:)?([a-z_]+)>", r"{\1}", rule.rule)
        for method in rule.methods - {"HEAD", "OPTIONS"}:
            ops.add((path, method))
    return ops


def test_spec_and_app_serve_the_same_learnora_operations(app):
    spec_ops = _spec_operations()
    app_ops = _app_operations(app)

    assert spec_ops, "no Learnora operations found in openapi.yml"
    assert spec_ops - app_ops == set(), "documented but not served"
    assert app_ops - spec_ops == set(), "served but not documented"


@pytest.mark.parametrize("field", [
    "tokens", "complete", "can_continue", "provider", "quota",
])
def test_documented_done_event_fields_exist_in_the_route(field):
    source = (Path(__file__).resolve().parents[2]
              / "routes" / "student" / "learnora" / "__init__.py").read_text()
    # The payload is built as a dict literal and then extended by assignment.
    assert re.search(rf"done_payload(\['{field}'\]\s*=|.*'{field}':)", source, re.S)
    spec = SPEC.read_text()
    assert field in spec[spec.index(f"{PREFIX}/chat:"):]


def test_list_endpoint_is_documented_without_a_page_parameter():
    spec = SPEC.read_text()
    block = spec[spec.index(f"{PREFIX}/conversation/list:"):spec.index(f"{PREFIX}/conversations/{{conversation_id}}:")]
    assert "name: limit" in block
    assert "PageParam" not in block
