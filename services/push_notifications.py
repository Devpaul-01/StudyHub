"""
Firebase Cloud Messaging for web push.

Setup:
1. Get a service-account key from the Firebase console.
2. Save it as firebase-credentials.json (or set FIREBASE_CREDENTIALS_PATH).
3. Set the FIREBASE_* web-app variables described in services/push_config.py.

Pushes are not sent from here directly. notification_service.notify() queues one
per committed notification on the push queue (after the caller's commit), and
services/jobs/push_jobs.py delivers it from the worker using send_to_token().
Nothing in a web request waits on Firebase (audit NOTIF-17).

Works outside the Flask application context.
"""

import logging
import os

import firebase_admin
from firebase_admin import credentials, messaging

logger = logging.getLogger(__name__)

# Outcomes of send_to_token()
SENT = "sent"
UNREGISTERED = "unregistered"   # the token is dead: remove it
FAILED = "failed"               # transient or unknown: worth retrying
DISABLED = "disabled"           # Firebase not configured in this process
NO_TOKEN = "no_token"

# How long FCM keeps an undelivered push for an offline device.
_TTL_SECONDS = "86400"


class PushNotificationService:
    """Firebase Cloud Messaging wrapper"""

    _initialized = False

    @classmethod
    def initialize(cls, app=None):
        """
        Initialize the Firebase Admin SDK (call once on startup, API and worker).

        Fails open: without credentials this logs a warning and push stays off.
        """
        if cls._initialized:
            return

        try:
            cred_path = os.getenv('FIREBASE_CREDENTIALS_PATH', 'firebase-credentials.json')

            if not os.path.exists(cred_path):
                msg = f"Firebase credentials not found at {cred_path}; push notifications are off"
                logger.warning(msg)
                if app:
                    app.logger.warning(msg)
                return

            cred = credentials.Certificate(cred_path)
            firebase_admin.initialize_app(cred)
            cls._initialized = True

            msg = "✅ Firebase initialized successfully"
            logger.info(msg)
            if app:
                app.logger.info(msg)

        except Exception as e:
            msg = f"Firebase initialization error: {e}"
            logger.error(msg)
            if app:
                app.logger.error(msg)

    @classmethod
    def is_enabled(cls) -> bool:
        """True once Firebase has been initialized in this process."""
        return cls._initialized

    @staticmethod
    def send_to_token(fcm_token, title, body, data=None) -> str:
        """
        Send one push to one device and say what happened (see the constants
        above). Never raises.

        The message is data-only (title, body and link travel in `data`): a
        message with a "notification" key is displayed by the SDK itself and its
        click target cannot be controlled, whereas the service worker opens the
        notification's own link from data (static/firebase-messaging-sw.js).
        """
        if not PushNotificationService._initialized:
            return DISABLED
        if not fcm_token:
            return NO_TOKEN

        try:
            payload = {str(k): str(v) for k, v in (data or {}).items() if v is not None}
            payload["title"] = title
            payload["body"] = body

            message = messaging.Message(
                data=payload,
                token=fcm_token,
                webpush=messaging.WebpushConfig(headers={"TTL": _TTL_SECONDS, "Urgency": "normal"}),
            )
            response = messaging.send(message)
            logger.info(f"✅ Push notification sent: {response}")
            return SENT

        except (messaging.UnregisteredError, messaging.SenderIdMismatchError):
            logger.warning(f"Dead FCM token: {str(fcm_token)[:20]}...")
            return UNREGISTERED

        except Exception as e:
            logger.error(f"Push notification error: {e}")
            return FAILED
