"""
Behaviour tests for the pure rendering functions in admin.init.js, run under
Node with a stubbed DOM (skipped when Node is not installed). They cover what
the Python route tests cannot see: that report text is escaped, that removed
content, notes and the severity picker render, and that the pager reflects
the page state.
"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

ADMIN_JS = Path(__file__).resolve().parents[2] / "static" / "js" / "admin" / "admin.init.js"

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")

_HARNESS = r"""
const vm = require('vm');
const fs = require('fs');
const elements = {};
const stubElement = () => ({ innerHTML: '', textContent: '', addEventListener() {}, querySelector() { return null; } });
const context = {
  document: {
    hidden: false,
    addEventListener() {},
    getElementById(id) { return elements[id] || (elements[id] = stubElement()); },
  },
  rootApi: {},
  console,
  setInterval() {},
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(process.argv[1], 'utf8'), context);
const input = JSON.parse(process.argv[2]);
const out = vm.runInContext(input.expression, context);
process.stdout.write(JSON.stringify(out === undefined ? null : out));
"""


def run_js(expression):
    result = subprocess.run(
        ["node", "-e", _HARNESS, str(ADMIN_JS), json.dumps({"expression": expression})],
        capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


@needs_node
def test_escape_html_escapes_quotes_as_well_as_angle_brackets():
    assert run_js("""escapeHtml('<b a="1" c=\\'2\\'>&')""") == (
        "&lt;b a=&quot;1&quot; c=&#39;2&#39;&gt;&amp;"
    )


@needs_node
def test_report_text_is_escaped():
    html = run_js("""reportCard({
        id: 1, type: 'post', status: 'pending', reason: '<img src=x onerror=alert(1)>',
        reported_at: null, description: '"><script>x</script>', reporter: {name: '<b>r</b>'},
        content_preview: {title: '<i>t</i>', excerpt: 'e', removed: false}
    })""")

    assert "<script>" not in html and "<img" not in html and "<i>t" not in html
    assert "&lt;img" in html


@needs_node
def test_pending_report_has_a_hidden_severity_picker_and_resolve_button():
    html = run_js("""reportCard({id: 7, type: 'message', status: 'pending', reason: 'spam',
        reporter: {name: 'r'}, content_preview: {body: 'hi', removed: false}})""")

    assert 'class="admin-mod-severity-select" hidden' in html
    assert 'data-report-id="7"' in html and 'data-report-type="message"' in html


@needs_node
def test_removed_content_is_labelled_and_resolved_reports_show_the_decision_and_notes():
    html = run_js("""reportCard({id: 2, type: 'post', status: 'reviewed', reason: 'spam',
        action_taken: 'content_removed', review_notes: 'clear spam',
        reviewer: {name: 'Mod'}, reporter: {name: 'r'},
        content_preview: {title: 'Gone', excerpt: 'x', removed: true}})""")

    assert "(content removed)" in html
    assert "Resolved by Mod" in html and "Content removed" in html and "clear spam" in html
    assert "admin-resolve-report" not in html


@needs_node
def test_pager_reflects_the_page_and_disables_the_ends():
    html = run_js("renderPager({total: 45, pages: 3}); document.getElementById('admin-mod-pager').innerHTML")

    assert "Page 1 of 3" in html and "45 reports" in html
    assert 'data-action="admin-reports-prev" disabled' in html
    assert 'data-action="admin-reports-next" disabled' not in html


@needs_node
def test_pager_is_empty_when_there_are_no_reports():
    html = run_js("renderPager({total: 0, pages: 0}); document.getElementById('admin-mod-pager').innerHTML")

    assert html == ""
