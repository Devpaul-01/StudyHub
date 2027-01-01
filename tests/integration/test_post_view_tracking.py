"""Concurrent POST /student/posts/<id>/view from one user counts once (AN-05).

Sequential behaviour is covered by test_posts_views.py; this needs PostgreSQL
to produce a real race."""
import threading

import pytest

from extensions import db
from models import Post, PostView

pytestmark = pytest.mark.integration


def test_concurrent_views_by_one_user_create_one_row(app, client, db_session, make_user, make_post, auth_headers, csrf_headers):
    with app.app_context():
        if db.engine.dialect.name != "postgresql":
            pytest.skip("needs PostgreSQL")
    author, viewer = make_user(), make_user()
    post = make_post(author)
    db_session.commit()
    pid, vid = post.id, viewer.id
    auth = auth_headers(viewer)

    n = 12
    barrier = threading.Barrier(n)
    codes = []

    def worker():
        with app.app_context():
            c = app.test_client()
            headers = {**auth, **csrf_headers(c)}
            barrier.wait()
            codes.append(c.post(f"/student/posts/{pid}/view", headers=headers).status_code)
            db.session.remove()

    threads = [threading.Thread(target=worker) for _ in range(n)]
    [t.start() for t in threads]
    [t.join() for t in threads]

    assert set(codes) == {200}
    db_session.expire_all()
    assert PostView.query.filter_by(user_id=vid, post_id=pid).count() == 1
    assert db.session.get(Post, pid).views_count == 1
