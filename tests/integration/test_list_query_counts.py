"""List endpoints must not issue one query per row."""
import datetime

import pytest
from sqlalchemy import event

from extensions import db
from tests.unit.factories import (
    make_assignment, make_connection, make_post, make_student_profile, make_thread, make_user,
)


def _count(client, url, headers):
    statements = []

    def record(*args):
        statements.append(args[2])

    db.session.remove()  # a warm identity map would hide lazy loads
    event.listen(db.engine, "before_cursor_execute", record)
    try:
        response = client.get(url, headers=headers)
    finally:
        event.remove(db.engine, "before_cursor_execute", record)
    assert response.status_code == 200
    return len(statements)


def _add_rows(session, me_id, n, start):
    from models import User

    me = session.get(User, me_id)
    for i in range(start, start + n):
        other = make_user(session, reputation=i + 1)
        make_student_profile(session, other)
        make_connection(session, other, me, status="accepted")
        make_post(session, other, post_type="question")
        make_thread(session, other, title=f"t{i}", max_members=10)
        make_assignment(session, other, is_shared_for_help=True,
                        due_date=datetime.datetime.utcnow() + datetime.timedelta(days=2))
    session.commit()


@pytest.mark.parametrize("url", [
    "/student/search/threads/open",
    "/student/search/posts/unanswered",
    "/student/search/users/top-contributors",
    "/student/homework/feed",
])
def test_query_count_does_not_grow_with_the_number_of_rows(client, db_session, auth_headers, url):
    me = make_user(db_session)
    make_student_profile(db_session, me)
    db_session.commit()
    me_id, headers = me.id, auth_headers(me)

    _add_rows(db_session, me_id, 2, 0)
    few = _count(client, url, headers)
    _add_rows(db_session, me_id, 6, 2)
    assert _count(client, url, headers) == few
