"""Tests for services/after_commit.py."""

from unittest.mock import MagicMock

from extensions import db
from services.after_commit import pending_hook_count, run_after_commit


def test_hook_runs_only_after_commit(db_session):
    hook = MagicMock()
    run_after_commit(hook, "a", k=1)
    hook.assert_not_called()
    assert pending_hook_count() == 1

    db.session.commit()

    hook.assert_called_once_with("a", k=1)
    assert pending_hook_count() == 0


def test_hooks_run_in_registration_order(db_session):
    calls = []
    run_after_commit(calls.append, 1)
    run_after_commit(calls.append, 2)
    db.session.commit()
    assert calls == [1, 2]


def test_hook_discarded_on_rollback(db_session):
    hook = MagicMock()
    run_after_commit(hook)
    db.session.rollback()
    db.session.commit()
    hook.assert_not_called()
    assert pending_hook_count() == 0


def test_failing_hook_does_not_break_commit_or_later_hooks(db_session):
    later = MagicMock()

    def boom():
        raise RuntimeError("nope")

    run_after_commit(boom)
    run_after_commit(later)
    db.session.commit()  # must not raise
    later.assert_called_once()


def test_hook_fires_once_only(db_session):
    hook = MagicMock()
    run_after_commit(hook)
    db.session.commit()
    db.session.commit()
    hook.assert_called_once()


# ── SAVEPOINT semantics ─────────────────────────────────────────────────────

def test_savepoint_release_does_not_fire_hooks_early(db_session):
    """SQLAlchemy fires after_commit when a SAVEPOINT is released; the outer
    transaction can still roll back, so nothing may run yet."""
    hook = MagicMock()
    run_after_commit(hook)
    with db.session.begin_nested():
        pass
    hook.assert_not_called()
    db.session.commit()
    hook.assert_called_once()


def test_hook_registered_in_rolled_back_savepoint_is_dropped_others_survive(db_session):
    survivor, doomed = MagicMock(), MagicMock()
    run_after_commit(survivor)
    try:
        with db.session.begin_nested():
            run_after_commit(doomed)
            raise RuntimeError("abort the savepoint")
    except RuntimeError:
        pass
    db.session.commit()
    survivor.assert_called_once()
    doomed.assert_not_called()


def test_hook_registered_in_committed_savepoint_runs_after_outer_commit(db_session):
    hook = MagicMock()
    with db.session.begin_nested():
        run_after_commit(hook)
    hook.assert_not_called()
    db.session.commit()
    hook.assert_called_once()


def test_outer_rollback_after_savepoint_drops_everything(db_session):
    hook = MagicMock()
    with db.session.begin_nested():
        run_after_commit(hook)
    db.session.rollback()
    db.session.commit()
    hook.assert_not_called()
