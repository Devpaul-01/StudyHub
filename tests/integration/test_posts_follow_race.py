"""Follow endpoint: duplicates are a clean 409 (audit F-19; follower notifications live in notification_service)."""
import pytest
from extensions import db
from models import PostFollow

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_duplicate_follow_is_409_and_creates_one_row(client, make_user, make_post, H):
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    assert client.post(f"{P}/posts/{post.id}/follow", headers=H(b)).status_code == 201
    assert client.post(f"{P}/posts/{post.id}/follow", headers=H(b)).status_code == 409
    assert PostFollow.query.filter_by(post_id=post.id, student_id=b.id).count() == 1


def test_lost_race_on_follow_is_409_not_500(client, make_user, make_post, H, monkeypatch):
    """Both requests passed the 'already following?' check; the unique constraint rejects the second."""
    a, b = make_user(), make_user()
    post = make_post(a)
    db.session.commit()
    db.session.add(PostFollow(post_id=post.id, student_id=b.id))
    db.session.commit()
    import routes.student.posts.crud as crud

    class _NoRows:
        def filter_by(self, **k):
            return self
        def first(self):
            return None
    real = crud.PostFollow.query
    monkeypatch.setattr(crud.PostFollow, "query", _NoRows(), raising=False)
    try:
        r = client.post(f"{P}/posts/{post.id}/follow", headers=H(b))
    finally:
        monkeypatch.setattr(crud.PostFollow, "query", real, raising=False)
    assert r.status_code == 409
