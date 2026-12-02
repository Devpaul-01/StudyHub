"""
Rate-limit keying for the Learnora AI routes (LRN-01).

AI_EXPENSIVE is declared with key_func=user_or_ip_key, but Flask-Limiter
evaluates the key before @token_required has set g.current_user_id, so the
limit used to be per IP. Every test client shares one IP, which makes this
a faithful reproduction of several students behind one campus NAT.
"""

import pytest

pytestmark = pytest.mark.integration


def test_one_students_ai_usage_does_not_throttle_another_student(
    client, make_user, auth_headers, csrf_headers
):
    heavy_user, other_user = make_user(), make_user()
    csrf = csrf_headers(client)  # call once per test: a second call rotates the cookie
    heavy = {**auth_headers(heavy_user), **csrf}
    other = {**auth_headers(other_user), **csrf}

    statuses = [
        client.post("/student/learnora/api/conversation/new", headers=heavy).status_code
        for _ in range(12)
    ]
    assert 429 in statuses  # the heavy user really is limited

    # A different student from the same IP must be unaffected.
    assert client.post("/student/learnora/api/conversation/new", headers=other).status_code == 201


def test_the_limit_still_applies_per_user(client, make_user, auth_headers, csrf_headers):
    user = make_user()
    headers = {**auth_headers(user), **csrf_headers(client)}

    statuses = [
        client.post("/student/learnora/api/conversation/new", headers=headers).status_code
        for _ in range(12)
    ]

    assert statuses[0] == 201
    assert statuses[-1] == 429
