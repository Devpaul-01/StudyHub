"""
Generated titles never overwrite a rename (LRN-25).
"""

import threading
import time

import pytest

from tests.integration.test_learnora_chat_route import _conversation  # noqa: F401

pytestmark = pytest.mark.integration

NEW = "/student/learnora/api/conversation/new"


def _wait(predicate, seconds=3):
    end = time.time() + seconds
    while time.time() < end:
        if predicate():
            return True
        time.sleep(0.02)
    return predicate()


def _title(conv_id):
    from extensions import db
    from models import AIConversation

    db.session.expire_all()
    return db.session.get(AIConversation, conv_id).title


@pytest.fixture
def gated_title(monkeypatch):
    """generate_conversation_title blocks until released, so a rename can land first."""
    import routes.student.learnora as module

    started, release, calls = threading.Event(), threading.Event(), []

    def fake(message, provider):
        calls.append(message)
        started.set()
        release.wait(timeout=5)
        return "Generated Title"

    monkeypatch.setattr(module, "generate_conversation_title", fake)
    monkeypatch.setattr(module.provider_manager, "get_working_provider", lambda **kw: None)
    return started, release, calls


def test_a_rename_during_title_generation_is_preserved(
    client, db_session, make_user, auth_headers, csrf_headers, gated_title
):
    started, release, _calls = gated_title
    user = make_user()
    headers = {**auth_headers(user), **csrf_headers(client)}

    created = client.post(NEW, headers=headers, json={"initial_message": "Explain how photosynthesis works"})
    conv_id = created.get_json()["data"]["conversation_id"]
    assert started.wait(timeout=3), "title generation should have started"

    renamed = client.put(f"/student/learnora/api/conversation/{conv_id}/title", headers=headers, json={"title": "My Biology Notes"})
    assert renamed.status_code == 200
    release.set()
    time.sleep(0.3)  # let the worker finish and (not) write

    assert _title(conv_id) == "My Biology Notes"


def test_the_generated_title_is_applied_when_nobody_renamed(
    client, db_session, make_user, auth_headers, csrf_headers, gated_title
):
    started, release, _calls = gated_title
    user = make_user()
    headers = {**auth_headers(user), **csrf_headers(client)}

    created = client.post(NEW, headers=headers, json={"initial_message": "Explain how photosynthesis works"})
    conv_id = created.get_json()["data"]["conversation_id"]
    started.wait(timeout=3)
    release.set()

    assert _wait(lambda: _title(conv_id) == "Generated Title")


def test_background_work_uses_a_bounded_pool_not_a_thread_per_request():
    import routes.student.learnora as module

    assert module._BACKGROUND._max_workers <= 8
