"""Firebase web-push configuration comes from the environment (audit NOTIF-04)."""
import pytest

from services import push_config

FULL = {
    "FIREBASE_WEB_API_KEY": "key", "FIREBASE_PROJECT_ID": "proj", "FIREBASE_MESSAGING_SENDER_ID": "123",
    "FIREBASE_APP_ID": "1:123:web:abc", "FIREBASE_VAPID_KEY": "vapid",
}


def test_complete_environment_yields_config():
    config = push_config.web_push_config(FULL)
    assert config == {
        "firebase": {"apiKey": "key", "projectId": "proj", "messagingSenderId": "123", "appId": "1:123:web:abc"},
        "vapidKey": "vapid",
    }


def test_optional_fields_are_included_when_present():
    env = {**FULL, "FIREBASE_AUTH_DOMAIN": "proj.firebaseapp.com", "FIREBASE_STORAGE_BUCKET": "proj.appspot.com"}
    firebase = push_config.web_push_config(env)["firebase"]
    assert firebase["authDomain"] == "proj.firebaseapp.com" and firebase["storageBucket"] == "proj.appspot.com"


@pytest.mark.parametrize("missing", sorted(FULL))
def test_any_missing_required_value_disables_push(missing):
    env = {k: v for k, v in FULL.items() if k != missing}
    assert push_config.web_push_config(env) is None


@pytest.mark.parametrize("blank", ["", "   "])
def test_blank_values_count_as_missing(blank):
    assert push_config.web_push_config({**FULL, "FIREBASE_VAPID_KEY": blank}) is None


def test_placeholder_free_by_construction():
    assert "YOUR_" not in str(push_config.web_push_config(FULL))


def test_service_worker_gets_the_config_and_cannot_break_out():
    config = {"firebase": {"apiKey": "k</script><script>alert(1)", "projectId": "p"}}
    source = push_config.render_service_worker(f"const C = {push_config.SERVICE_WORKER_MARKER};", config)
    assert "</script>" not in source and '"projectId": "p"' in source


def test_service_worker_template_without_marker_is_an_error():
    with pytest.raises(ValueError):
        push_config.render_service_worker("no marker here", {"firebase": {}})
