"""Comment like / helpful / solution: atomic counters and repeat-safe behaviour (audit F-04, F-09, F-15)."""
import pytest
from extensions import db
from models import (Comment, CommentHelpfulMark, CommentLike, Notification, ReputationHistory, User)

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def _awards(user_id, action):
    return ReputationHistory.query.filter_by(user_id=user_id, action=action).count()


def test_solution_reward_paid_once_and_notified_once(client, make_user, make_post, make_comment, H):
    author, helper = make_user(), make_user()
    post = make_post(author, post_type="question")
    c = make_comment(post, helper)
    db.session.commit()
    for _ in range(3):
        assert client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": c.id}, headers=H(author)).status_code == 200
        assert client.post(f"{P}/posts/{post.id}/unmark-solution", json={"comment_id": c.id}, headers=H(author)).status_code == 200
    client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": c.id}, headers=H(author))
    db.session.expire_all()
    assert _awards(helper.id, "comment_marked_solution") == 1
    assert User.query.get(helper.id).reputation == 15
    assert Notification.query.filter_by(user_id=helper.id, notification_type="solution_accepted").count() == 1


def test_remarking_current_solution_is_a_noop(client, make_user, make_post, make_comment, H):
    author, helper = make_user(), make_user()
    post = make_post(author, post_type="question")
    c = make_comment(post, helper)
    db.session.commit()
    for _ in range(2):
        assert client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": c.id}, headers=H(author)).status_code == 200
    assert _awards(helper.id, "comment_marked_solution") == 1


def test_only_one_solution_and_deleted_comment_rejected(client, make_user, make_post, make_comment, H):
    author, h1, h2 = make_user(), make_user(), make_user()
    post = make_post(author, post_type="question")
    c1, c2 = make_comment(post, h1), make_comment(post, h2)
    gone = make_comment(post, h1)
    gone.is_deleted = True
    db.session.commit()
    client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": c1.id}, headers=H(author))
    client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": c2.id}, headers=H(author))
    assert Comment.query.filter_by(post_id=post.id, is_solution=True).count() == 1
    assert client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": gone.id}, headers=H(author)).status_code == 400


def test_unmark_requires_the_comment_to_be_the_solution(client, make_user, make_post, make_comment, H):
    author, helper = make_user(), make_user()
    post = make_post(author, post_type="question")
    c = make_comment(post, helper)
    db.session.commit()
    assert client.post(f"{P}/posts/{post.id}/unmark-solution", json={"comment_id": c.id}, headers=H(author)).status_code == 400


def test_helpful_mark_unmark_cycles_award_once_and_keep_counters_exact(client, make_user, make_post, make_comment, H):
    author, marker = make_user(), make_user()
    post = make_post(author)
    c = make_comment(post, author)
    db.session.commit()
    for _ in range(3):
        client.post(f"{P}/comments/{c.id}/mark-helpful", headers=H(marker))   # mark
        client.post(f"{P}/comments/{c.id}/mark-helpful", headers=H(marker))   # unmark
    client.post(f"{P}/comments/{c.id}/mark-helpful", headers=H(marker))       # final mark
    db.session.expire_all()
    assert _awards(author.id, "comment_marked_helpful") == 1
    assert Comment.query.get(c.id).helpful_count == 1
    u = User.query.get(author.id)
    assert u.total_helpful == 1 and u.total_helps_received == 1
    assert CommentHelpfulMark.query.filter_by(comment_id=c.id).count() == 1


def test_helpful_counters_never_go_negative(client, make_user, make_post, make_comment, H):
    author, marker = make_user(), make_user()
    post = make_post(author)
    c = make_comment(post, author)
    db.session.commit()
    client.post(f"{P}/comments/{c.id}/mark-helpful", headers=H(marker))
    db.session.execute(Comment.__table__.update().where(Comment.id == c.id).values(helpful_count=0))
    db.session.commit()
    client.post(f"{P}/comments/{c.id}/mark-helpful", headers=H(marker))      # unmark with counter already 0
    db.session.expire_all()
    assert Comment.query.get(c.id).helpful_count == 0


def test_comment_like_unlike_like_notifies_once_and_counts_exactly(client, make_user, make_post, make_comment, H):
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
