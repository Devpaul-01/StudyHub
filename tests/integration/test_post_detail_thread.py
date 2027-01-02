"""A post's study thread must be reachable from the post."""


def _detail(client, headers, post_id):
    response = client.get(f"/student/posts/{post_id}", headers=headers)
    assert response.status_code == 200
    return response.get_json()["data"]


def test_detail_points_at_the_study_thread(client, auth_headers, db_session, make_user, make_post, make_thread, make_thread_member):
    author, reader = make_user(), make_user()
    post = make_post(author, thread_enabled=True)
    thread = make_thread(author, post_id=post.id)
    make_thread_member(thread, author, role="creator")
    db_session.commit()
    assert _detail(client, auth_headers(author), post.id)["thread"] == {"id": thread.id, "is_member": True}
    assert _detail(client, auth_headers(reader), post.id)["thread"] == {"id": thread.id, "is_member": False}


def test_detail_without_a_thread(client, auth_headers, db_session, make_user, make_post):
    author = make_user()
    post = make_post(author)
    db_session.commit()
    assert _detail(client, auth_headers(author), post.id)["thread"] is None
