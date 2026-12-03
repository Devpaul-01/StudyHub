"""
Firebase is initialised at startup (audit NOTIF-04).

Regression for commit 8536738 ("Update app.py"), which deleted the
PushNotificationService.initialize() call and left every push a silent no-op while
the UI still offered the toggle.
"""
import os
import subprocess
import sys
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration
ROOT = Path(__file__).resolve().parents[2]


def test_every_create_app_initialises_firebase_once():
    """Regression for commit 8536738, which deleted the call and left every push a
    silent no-op. Runs create_app() for real in a child process."""
    script = (
        "import os\n"
        "os.environ.update(SECRET_KEY='x'*32, DATABASE_NEW_URL='sqlite:///:memory:', SCHEDULER_ENABLED='false',"
        " REDIS_URL='redis://localhost:6399/0', RATE_LIMIT_ENABLED='false', FLASK_ENV='testing')\n"
        "from unittest.mock import patch\n"
        "with patch('services.push_notifications.PushNotificationService.initialize') as init:\n"
        "    import app as appmod\n"
        "    before = init.call_count   # importing app.py already builds one app\n"
        "    appmod.create_app()\n"
        "    print('INIT_DELTA=%d' % (init.call_count - before))\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", script], cwd=ROOT, capture_output=True, text=True, timeout=120,
        env={**os.environ, "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1"},
    )
    assert "INIT_DELTA=1" in result.stdout, result.stdout[-800:] + result.stderr[-800:]
