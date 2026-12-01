"""
The service worker is served with the environment's Firebase config, and the
settings toggle exists only when push is configured (audit NOTIF-04).
"""
import re
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

ENV = {
    "FIREBASE_WEB_API_KEY": "test-key", "FIREBASE_PROJECT_ID": "test-proj",
    "FIREBASE_MESSAGING_SENDER_ID": "999", "FIREBASE_APP_ID": "1:999:web:abc", "FIREBASE_VAPID_KEY": "test-vapid",
}
ALL = list(ENV) + ["FIREBASE_AUTH_DOMAIN", "FIREBASE_STORAGE_BUCKET"]
ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def unconfigured(monkeypatch):
    for name in ALL:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def configured(monkeypatch, unconfigured):
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)


def test_service_worker_is_404_when_push_is_not_configured(client, unconfigured):
    assert client.get("/firebase-messaging-sw.js").status_code == 404


def test_service_worker_carries_the_environment_config(client, configured):
    resp = client.get("/firebase-messaging-sw.js")
    assert resp.status_code == 200
    assert resp.mimetype == "application/javascript"
    body = resp.get_data(as_text=True)
    assert '"projectId": "test-proj"' in body and '"apiKey": "test-key"' in body
    assert "YOUR_" not in body and "__FIREBASE_CONFIG__" not in body
    assert resp.headers["Cache-Control"] == "no-cache"


@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
def test_rendered_service_worker_is_valid_javascript(client, configured, tmp_path):
    body = client.get("/firebase-messaging-sw.js").get_data(as_text=True)
    path = tmp_path / "sw.js"
    path.write_text(body, encoding="utf-8")
    result = subprocess.run(["node", "--check", str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr


def test_push_toggle_is_rendered_only_when_configured():
    """The toggle must sit inside the {% if push_web_config %} block."""
    html = (ROOT / "templates/post/feed2.html").read_text(encoding="utf-8")
    block = re.search(r"\{% if push_web_config %\}(.*?)\{% endif %\}", html, re.S)
    assert block, "push block is not guarded"
    assert 'id="toggle-push-notification"' in block.group(1)
    assert html.count('id="toggle-push-notification"') == 1, "toggle also rendered outside the guard"


def test_context_processor_exposes_the_config(app, configured):
    with app.test_request_context("/"):
        context = {}
        app.update_template_context(context)
    assert context["push_web_config"]["vapidKey"] == "test-vapid"


def test_context_processor_is_none_when_unconfigured(app, unconfigured):
    with app.test_request_context("/"):
        context = {}
        app.update_template_context(context)
    assert context["push_web_config"] is None
