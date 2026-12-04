"""Comment likes: race-safe, atomic counter, notified once (audit F-09, F-15)."""
import pytest
from extensions import db
from models import Comment, CommentLike, Notification

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_like_unlike_like_counts_exactly_and_notifies_once(client, make_user, make_post, make_comment, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    c = make_comment(post, a)
    db.session.commit()
    for _ in range(3):
        client.post(f"{P}/comments/{c.id}/like", headers=H(b))
        client.post(f"{P}/comments/{c.id}/like", headers=H(b))
    client.post(f"{P}/comments/{c.id}/like", headers=H(b))
    assert Notification.query.filter_by(user_id=a.id, notification_type="like").count() == 1
    db.session.expire_all()
    assert Comment.query.get(c.id).likes_count == 1
    assert CommentLike.query.filter_by(comment_id=c.id).count() == 1


def test_like_counter_is_relative_not_lost_when_row_changes_underneath(client, make_user, make_post, make_comment, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    c = make_comment(post, a)
    db.session.commit()
    db.session.execute(Comment.__table__.update().where(Comment.id == c.id).values(likes_count=40))
    db.session.commit()
    client.post(f"{P}/comments/{c.id}/like", headers=H(b))
    db.session.expire_all()
    assert Comment.query.get(c.id).likes_count == 41


def test_unlike_never_goes_negative(client, make_user, make_post, make_comment, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    c = make_comment(post, a)
    db.session.commit()
    client.post(f"{P}/comments/{c.id}/like", headers=H(b))
    db.session.execute(Comment.__table__.update().where(Comment.id == c.id).values(likes_count=0))
    db.session.commit()
    client.post(f"{P}/comments/{c.id}/like", headers=H(b))      # unlike with the counter already 0
    db.session.expire_all()
    assert Comment.query.get(c.id).likes_count == 0
