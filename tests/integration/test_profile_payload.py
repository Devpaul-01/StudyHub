"""Fields the React profile and settings screens read from the profile payloads."""


def test_recent_posts_report_which_are_pinned(client, make_user, make_student_profile, make_post, auth_headers):
    owner, viewer = make_user(), make_user()
    make_student_profile(owner)
    make_student_profile(viewer)
    pinned = make_post(owner, is_pinned=True)
    plain = make_post(owner)

    resp = client.get(f"/student/profile/{owner.username}", headers=auth_headers(viewer))

    assert resp.status_code == 200
    posts = {p["id"]: p for p in resp.get_json()["data"]["recent_posts"]}
    assert posts[pinned.id]["is_pinned"] is True
    assert posts[plain.id]["is_pinned"] is False


def test_own_profile_data_reports_connection_settings(client, make_user, make_student_profile, auth_headers):
    user = make_user()
    make_student_profile(user)

    default = client.get("/student/profile/me/data", headers=auth_headers(user))
    assert default.get_json()["data"]["connection_settings"] == {"enable_sound": True}

    user.connection_settings = {"enable_sound": False}
    from extensions import db
    db.session.commit()

    muted = client.get("/student/profile/me/data", headers=auth_headers(user))
    assert muted.get_json()["data"]["connection_settings"] == {"enable_sound": False}
