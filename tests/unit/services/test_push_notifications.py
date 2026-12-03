"""
Tests for services/push_notifications.py.

Firebase Admin SDK calls are mocked throughout — these tests never touch
a real Firebase project. PushNotificationService._initialized is a
class-level flag, so every test resets it via the autouse
`reset_push_service_state` fixture to avoid state leaking between tests
(including from whatever order other test modules happen to run in).

Previously zero tests existed for this module at all.
"""

from unittest.mock import Mock, patch

import pytest

import services.push_notifications as push_notifications
from services.push_notifications import (
    DISABLED, FAILED, NO_TOKEN, SENT, UNREGISTERED, PushNotificationService,
)


@pytest.fixture(autouse=True)
def reset_push_service_state():
    """
    PushNotificationService._initialized is a class attribute shared
    across every test in the process — reset it before and after each
    test so one test's initialize()/failure doesn't leak into the next.
    """
    original = PushNotificationService._initialized
    PushNotificationService._initialized = False
    yield
    PushNotificationService._initialized = original


# ============================================================================
# PushNotificationService.initialize
# ============================================================================

def test_initialize_skips_when_credentials_file_missing():
    with patch.object(push_notifications.os.path, "exists", return_value=False):
        with patch.object(push_notifications.firebase_admin, "initialize_app") as mock_init:
            PushNotificationService.initialize()

    mock_init.assert_not_called()
    assert PushNotificationService._initialized is False


def test_initialize_succeeds_when_credentials_file_present():
    with patch.object(push_notifications.os.path, "exists", return_value=True), \
         patch.object(push_notifications.credentials, "Certificate", return_value=Mock()), \
         patch.object(push_notifications.firebase_admin, "initialize_app") as mock_init:
        PushNotificationService.initialize()

    mock_init.assert_called_once()
    assert PushNotificationService._initialized is True


def test_initialize_is_idempotent_once_already_initialized():
    PushNotificationService._initialized = True

    with patch.object(push_notifications.firebase_admin, "initialize_app") as mock_init:
        PushNotificationService.initialize()

    mock_init.assert_not_called()


def test_initialize_catches_exception_and_leaves_uninitialized():
    with patch.object(push_notifications.os.path, "exists", return_value=True), \
         patch.object(push_notifications.credentials, "Certificate", side_effect=RuntimeError("boom")):
        PushNotificationService.initialize()  # must not raise

    assert PushNotificationService._initialized is False


def test_initialize_logs_to_app_logger_when_app_instance_provided():
    fake_app = Mock()
    with patch.object(push_notifications.os.path, "exists", return_value=False):
        PushNotificationService.initialize(app=fake_app)

    fake_app.logger.warning.assert_called_once()


# ============================================================================
# PushNotificationService.send_notification


# ============================================================================
# PushNotificationService.is_enabled
# ============================================================================

def test_is_enabled_reflects_initialization():
    assert PushNotificationService.is_enabled() is False
    PushNotificationService._initialized = True
    assert PushNotificationService.is_enabled() is True


# ============================================================================
# PushNotificationService.send_to_token (audit NOTIF-17)
# ============================================================================

def test_send_reports_disabled_when_not_initialized():
    assert PushNotificationService.send_to_token("tok", "T", "B") == DISABLED


def test_send_reports_no_token():
    PushNotificationService._initialized = True
    assert PushNotificationService.send_to_token(None, "T", "B") == NO_TOKEN
    assert PushNotificationService.send_to_token("", "T", "B") == NO_TOKEN


def test_send_happy_path_is_data_only_with_the_link_in_data():
    """No 'notification' key: the SDK would display it itself and the click target
    could not be controlled. The service worker opens data.link instead."""
    PushNotificationService._initialized = True
    with patch.object(push_notifications.messaging, "send", return_value="message-id-123") as mock_send:
        result = PushNotificationService.send_to_token(
            "device-token", "Hello", "World", data={"link": "/student/posts/view/4", "notification_id": 9, "skip": None},
        )
    assert result == SENT
    message = mock_send.call_args[0][0]
    assert message.token == "device-token"
    assert message.notification is None
    assert message.data == {"link": "/student/posts/view/4", "notification_id": "9", "title": "Hello", "body": "World"}
    assert message.webpush.headers["TTL"] == "86400"


def test_send_reports_a_dead_token_so_the_caller_can_remove_it():
    PushNotificationService._initialized = True
    with patch.object(push_notifications.messaging, "send",
                      side_effect=push_notifications.messaging.UnregisteredError("gone")):
        assert PushNotificationService.send_to_token("stale", "T", "B") == UNREGISTERED


def test_send_treats_a_foreign_sender_token_as_dead():
    PushNotificationService._initialized = True
    with patch.object(push_notifications.messaging, "send",
                      side_effect=push_notifications.messaging.SenderIdMismatchError("other project")):
        assert PushNotificationService.send_to_token("foreign", "T", "B") == UNREGISTERED


def test_send_reports_other_errors_as_failed_without_raising():
    PushNotificationService._initialized = True
    with patch.object(push_notifications.messaging, "send", side_effect=RuntimeError("network down")):
        assert PushNotificationService.send_to_token("tok", "T", "B") == FAILED


def test_send_without_extra_data_still_carries_title_and_body():
    PushNotificationService._initialized = True
    with patch.object(push_notifications.messaging, "send", return_value="id") as mock_send:
        PushNotificationService.send_to_token("tok", "Title", "Body")
    assert mock_send.call_args[0][0].data == {"title": "Title", "body": "Body"}
