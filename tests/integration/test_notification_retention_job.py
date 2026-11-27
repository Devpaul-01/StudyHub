"""purge_old_notifications_job: bounded retention for the notifications table (audit NOTIF-14)."""
import datetime

import pytest

from models import Notification
from services.jobs import maintenance_jobs
from services.jobs.maintenance_jobs import purge_old_notifications_job

pytestmark = pytest.mark.integration

DAY = datetime.timedelta(days=1)
NOW = datetime.datetime.utcnow


def _age(days):
    return NOW() - days * DAY


def _count(user):
    return Notification.query.filter_by(user_id=user.id).count()


def test_old_read_notifications_are_deleted_recent_ones_kept(db_session, make_user, make_notification):
    user = make_user()
    old_read = make_notification(user, is_read=True, created_at=_age(61)).id
    recent_read = make_notification(user, is_read=True, created_at=_age(59)).id
    db_session.commit()

    result = purge_old_notifications_job()

    assert result["read_deleted"] == 1
    assert Notification.query.get(old_read) is None
    assert Notification.query.get(recent_read) is not None


def test_unread_notifications_get_a_much_longer_grace_period(db_session, make_user, make_notification):
    user = make_user()
    sixty_one_days_unread = make_notification(user, is_read=False, created_at=_age(61)).id
    over_a_year_unread = make_notification(user, is_read=False, created_at=_age(366)).id
    db_session.commit()

    result = purge_old_notifications_job()

    assert result["unread_deleted"] == 1
    assert Notification.query.get(sixty_one_days_unread) is not None
    assert Notification.query.get(over_a_year_unread) is None


def test_other_users_rows_are_never_touched_by_the_cap(db_session, make_user, make_notification, monkeypatch):
    monkeypatch.setattr(maintenance_jobs, "NOTIFICATION_PER_USER_CAP", 5)
    heavy, light = make_user(), make_user()
    for i in range(8):
        make_notification(heavy, created_at=_age(1) + datetime.timedelta(minutes=i))
    for i in range(3):
        make_notification(light, created_at=_age(1) + datetime.timedelta(minutes=i))
    db_session.commit()

    result = purge_old_notifications_job()

    assert result["over_cap_users"] == 1 and result["over_cap_deleted"] == 3
    assert _count(heavy) == 5 and _count(light) == 3


def test_cap_keeps_the_newest_rows(db_session, make_user, make_notification, monkeypatch):
    monkeypatch.setattr(maintenance_jobs, "NOTIFICATION_PER_USER_CAP", 3)
    user = make_user()
    ids = [make_notification(user, created_at=_age(1) + datetime.timedelta(minutes=i)).id for i in range(6)]
    db_session.commit()

    purge_old_notifications_job()

    kept = sorted(n.id for n in Notification.query.filter_by(user_id=user.id))
    assert kept == sorted(ids[-3:])


def test_cap_handles_identical_timestamps_exactly(db_session, make_user, make_notification, monkeypatch):
    monkeypatch.setattr(maintenance_jobs, "NOTIFICATION_PER_USER_CAP", 4)
    user = make_user()
    same = _age(1)
    for _ in range(10):
        make_notification(user, created_at=same)
    db_session.commit()

    purge_old_notifications_job()

    assert _count(user) == 4


def test_runs_in_batches_and_is_idempotent(db_session, make_user, make_notification, monkeypatch):
    monkeypatch.setattr(maintenance_jobs, "NOTIFICATION_CLEANUP_BATCH_SIZE", 3)
    user = make_user()
    for _ in range(10):
        make_notification(user, is_read=True, created_at=_age(90))
    keep = make_notification(user, is_read=True, created_at=_age(1)).id
    db_session.commit()

    first = purge_old_notifications_job()
    second = purge_old_notifications_job()

    assert first["read_deleted"] == 10
    assert second == {"read_deleted": 0, "unread_deleted": 0, "over_cap_users": 0, "over_cap_deleted": 0}
    assert Notification.query.get(keep) is not None


def test_nothing_to_do_is_fine(db_session):
    assert purge_old_notifications_job()["read_deleted"] == 0


def test_job_is_registered_with_the_scheduler():
    """The daily job must actually be scheduled (a defined-but-unregistered job does nothing)."""
    import inspect
    import scheduler
    source = inspect.getsource(scheduler.init_scheduler)
    assert 'id="notification_cleanup"' in source
    assert callable(scheduler._job_notification_cleanup)
