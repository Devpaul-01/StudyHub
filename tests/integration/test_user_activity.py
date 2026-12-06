"""Daily activity row: created once, incremented atomically (audit F-31)."""
import datetime
import pytest
from extensions import db
from models import UserActivity
from services.post_service import update_user_activity

pytestmark = pytest.mark.integration


def test_first_activity_creates_the_row_and_later_ones_increment_it(make_user):
    u = make_user()
    update_user_activity(u.id, "post")
    update_user_activity(u.id, "comment")
    update_user_activity(u.id, "post")
    db.session.commit()
    rows = UserActivity.query.filter_by(user_id=u.id).all()
    assert len(rows) == 1
    r = rows[0]
    assert (r.posts_created, r.comments_created, r.activity_score) == (2, 1, 12)
    assert r.activity_date == datetime.datetime.utcnow().date()


def test_a_second_first_of_the_day_does_not_raise(make_user):
    """Simulates the race: the row already exists when the 'create' step runs."""
    u = make_user()
    db.session.add(UserActivity(user_id=u.id, activity_date=datetime.datetime.utcnow().date(),
                                posts_created=3, activity_score=15))
    db.session.flush()
    update_user_activity(u.id, "post")          # used to be able to hit the unique constraint
    db.session.commit()
    row = UserActivity.query.filter_by(user_id=u.id).one()
    assert row.posts_created == 4 and row.activity_score == 20


def test_unknown_activity_type_only_ensures_the_row(make_user):
    u = make_user()
    update_user_activity(u.id, "something-else")
    db.session.commit()
    assert UserActivity.query.filter_by(user_id=u.id).one().activity_score == 0


def test_increments_are_relative_updates_not_lost_to_a_stale_object(make_user):
    u = make_user()
    row = update_user_activity(u.id, "post")
    db.session.commit()
    UserActivity.query.get(row.id)              # loaded before the "other worker" writes
    db.session.execute(UserActivity.__table__.update().where(UserActivity.id == row.id).values(posts_created=10))
    update_user_activity(u.id, "post")
    db.session.commit()
    db.session.expire_all()
    assert UserActivity.query.get(row.id).posts_created == 11
