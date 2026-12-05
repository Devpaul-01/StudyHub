"""views_count = unique viewers, recorded once via POST /view (audit F-10)."""
import pytest
from extensions import db
from models import Post, PostView
from sqlalchemy.exc import IntegrityError

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


def test_view_counts_each_viewer_once(client, make_user, make_post, H):
    author, v1, v2 = make_user(), make_user(), make_user()
    post = make_post(author)
    db.session.commit()
    for _ in range(3):
        assert client.post(f"{P}/posts/{post.id}/view", headers=H(v1)).status_code == 200
    client.post(f"{P}/posts/{post.id}/view", headers=H(v2))
    db.session.expire_all()
    assert Post.query.get(post.id).views_count == 2
    assert PostView.query.filter_by(post_id=post.id).count() == 2


def test_author_views_not_counted(client, make_user, make_post, H):
    author = make_user()
    post = make_post(author)
    db.session.commit()
    client.post(f"{P}/posts/{post.id}/view", headers=H(author))
    db.session.expire_all()
    assert Post.query.get(post.id).views_count == 0
    assert PostView.query.count() == 0


def test_reading_post_page_does_not_inflate_views(client, make_user, make_post, H):
    author, viewer = make_user(), make_user()
    post = make_post(author)
    db.session.commit()
    for _ in range(5):
        client.get(f"{P}/posts/{post.id}", headers=H(viewer))
        client.get(f"{P}/posts/{post.id}/quick-view", headers=H(viewer))
    db.session.expire_all()
    assert Post.query.get(post.id).views_count == 0


def test_view_missing_post_404(client, make_user, H):
    u = make_user()
    db.session.commit()
    assert client.post(f"{P}/posts/999999/view", headers=H(u)).status_code == 404


def test_db_rejects_duplicate_view_rows(make_user, make_post):
    """The unique constraint now really enforces one row per viewer (it used to include viewed_at)."""
    a, v = make_user(), make_user()
    post = make_post(a)
    db.session.add(PostView(user_id=v.id, post_id=post.id))
    db.session.flush()
    db.session.add(PostView(user_id=v.id, post_id=post.id))
    with pytest.raises(IntegrityError):
        db.session.flush()
    db.session.rollback()


def test_reconciliation_keeps_view_counts_consistent(client, make_user, make_post, H):
    from services.reconciliation_service import reconcile_denormalized_counts
    author, v1 = make_user(), make_user()
    post = make_post(author)
    db.session.commit()
    client.post(f"{P}/posts/{post.id}/view", headers=H(v1))
    client.get(f"{P}/posts/{post.id}", headers=H(v1))
    rep = reconcile_denormalized_counts()
    db.session.expire_all()
    assert Post.query.get(post.id).views_count == 1
    assert not [d for d in rep.drifts_found if d.column == "views_count"]
