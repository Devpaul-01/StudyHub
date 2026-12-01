"""
Firebase web-push configuration, read from the environment (audit NOTIF-04).

push.config.js and firebase-messaging-sw.js used to hold literal 'YOUR_...'
placeholders that had to be edited by hand and kept in sync in two places, while
the settings menu offered a "Push Notifications" toggle regardless. Now the
values come from the environment, the page and the service worker receive them
from the server, and the toggle is not rendered unless push is configured.

Environment variables (Firebase console -> Project settings):
  FIREBASE_WEB_API_KEY, FIREBASE_PROJECT_ID, FIREBASE_MESSAGING_SENDER_ID,
  FIREBASE_APP_ID, FIREBASE_VAPID_KEY      (required)
  FIREBASE_AUTH_DOMAIN, FIREBASE_STORAGE_BUCKET   (optional)
Server-side sending additionally needs FIREBASE_CREDENTIALS_PATH
(see services/push_notifications.py).
"""
import json
import os

_FIELDS = {
    "apiKey": "FIREBASE_WEB_API_KEY",
    "authDomain": "FIREBASE_AUTH_DOMAIN",
    "projectId": "FIREBASE_PROJECT_ID",
    "storageBucket": "FIREBASE_STORAGE_BUCKET",
    "messagingSenderId": "FIREBASE_MESSAGING_SENDER_ID",
    "appId": "FIREBASE_APP_ID",
}
_REQUIRED = ("apiKey", "projectId", "messagingSenderId", "appId")
_VAPID_ENV = "FIREBASE_VAPID_KEY"

# Replaced with the JSON config when the service worker is served.
SERVICE_WORKER_MARKER = "/*__FIREBASE_CONFIG__*/null"


def web_push_config(env=None):
    """{"firebase": {...}, "vapidKey": "..."} or None when push is not configured."""
    env = os.environ if env is None else env
    firebase = {key: (env.get(var) or "").strip() for key, var in _FIELDS.items()}
    vapid_key = (env.get(_VAPID_ENV) or "").strip()
    if not vapid_key or any(not firebase[key] for key in _REQUIRED):
        return None
    return {"firebase": {k: v for k, v in firebase.items() if v}, "vapidKey": vapid_key}


def render_service_worker(template_text: str, config) -> str:
    """Insert the Firebase config into the service worker source."""
    if SERVICE_WORKER_MARKER not in template_text:
        raise ValueError("service worker template is missing its config marker")
    # json.dumps output is valid JS; "</" is escaped so it can never end a <script>.
    payload = json.dumps(config["firebase"]).replace("</", "<\\/")
    return template_text.replace(SERVICE_WORKER_MARKER, payload)
