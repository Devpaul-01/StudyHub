"""Integration tests for the per-device push token endpoints and logout clearing."""
from models import PushToken

URL = "/student/profile/fcm-token"
LIST_URL = "/student/profile/fcm-tokens"


def _headers(client, auth_headers, csrf_headers, user):
    return {**auth_headers(user), **csrf_headers(client)}


def _register(client, headers, token, **extra):
    resp = client.post(URL, json={"token": token, **extra}, headers=headers)
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()["data"]["device_id"]


def test_a_person_can_register_several_devices(client, db_session, make_user, auth_headers, csrf_headers):
    """Regression: a second device used to replace the first, so push followed whichever signed in last."""
    user = make_user()
    h = _headers(client, auth_headers, csrf_headers, user)

    first = _register(client, h, "laptop-token", device_label="Chrome on Windows")
    second = _register(client, h, "phone-token", device_label="Chrome on Android")

    assert first != second
    assert PushToken.query.filter_by(user_id=user.id).count() == 2
    devices = client.get(LIST_URL, headers=h).get_json()["data"]["devices"]
    assert {d["id"] for d in devices} == {first, second}
    assert {d["device_label"] for d in devices} == {"Chrome on Windows", "Chrome on Android"}
    assert all("token" not in d for d in devices), "tokens are never sent back to the client"


def test_registering_the_same_token_again_is_one_device(client, db_session, make_user, auth_headers, csrf_headers):
    user = make_user()
    h = _headers(client, auth_headers, csrf_headers, user)
    a = _register(client, h, "same-token")
    b = _register(client, h, "same-token", device_label="Renamed")
    assert a == b
    assert PushToken.query.filter_by(user_id=user.id).count() == 1
    assert PushToken.query.get(a).device_label == "Renamed"


def test_saving_a_token_detaches_it_from_other_accounts(client, db_session, make_user, auth_headers, csrf_headers):
    """A device token belongs to one account: the one that registered it last."""
    first, second = make_user(), make_user()
    _register(client, _headers(client, auth_headers, csrf_headers, first), "device-token")
    _register(client, _headers(client, auth_headers, csrf_headers, second), "device-token")

    db_session.expire_all()
    assert PushToken.query.filter_by(user_id=first.id).count() == 0
    assert PushToken.query.filter_by(user_id=second.id).count() == 1
    assert PushToken.query.filter_by(token="device-token").count() == 1


def test_other_accounts_devices_are_untouched(client, db_session, make_user, auth_headers, csrf_headers):
    first, second = make_user(), make_user()
    _register(client, _headers(client, auth_headers, csrf_headers, first), "first-device")
    _register(client, _headers(client, auth_headers, csrf_headers, second), "second-device")
    assert PushToken.query.filter_by(user_id=first.id).count() == 1


def test_token_validation(client, make_user, auth_headers, csrf_headers):
    user = make_user()
    h = _headers(client, auth_headers, csrf_headers, user)
    assert client.post(URL, json={}, headers=h).status_code == 400
    assert client.post(URL, json={"token": "x" * 501}, headers=h).status_code == 400


def test_the_device_list_is_bounded(client, db_session, make_user, auth_headers, csrf_headers):
    user = make_user()
    h = _headers(client, auth_headers, csrf_headers, user)
    for n in range(12):
        _register(client, h, f"token-{n}")
    assert PushToken.query.filter_by(user_id=user.id).count() == 10


def test_turning_off_one_device_leaves_the_others(client, db_session, make_user, auth_headers, csrf_headers):
    user = make_user()
    h = _headers(client, auth_headers, csrf_headers, user)
    laptop = _register(client, h, "laptop")
    _register(client, h, "phone")

    assert client.delete(f"{URL}/{laptop}", headers=h).status_code == 200

    remaining = PushToken.query.filter_by(user_id=user.id).all()
    assert [r.token for r in remaining] == ["phone"]


def test_you_cannot_remove_someone_elses_device(client, db_session, make_user, auth_headers, csrf_headers):
    mine, theirs = make_user(), make_user()
    their_device = _register(client, _headers(client, auth_headers, csrf_headers, theirs), "theirs")

    resp = client.delete(f"{URL}/{their_device}", headers=_headers(client, auth_headers, csrf_headers, mine))

    assert resp.status_code == 404
    assert PushToken.query.get(their_device) is not None
    assert client.delete(f"{URL}/9999999", headers=_headers(client, auth_headers, csrf_headers, mine)).status_code == 404


def test_turning_off_everywhere(client, db_session, make_user, auth_headers, csrf_headers):
    user, other = make_user(), make_user()
    _register(client, _headers(client, auth_headers, csrf_headers, other), "c")
    h = _headers(client, auth_headers, csrf_headers, user)
    _register(client, h, "a")
    _register(client, h, "b")

    assert client.delete(URL, headers=h).status_code == 200

    assert PushToken.query.filter_by(user_id=user.id).count() == 0
    assert PushToken.query.filter_by(user_id=other.id).count() == 1


def _logout(client, auth_headers, csrf_headers, user, **body):
    headers = auth_headers(user)
    # Logout identifies the user from the access_token cookie.
    client.set_cookie("access_token", headers["Authorization"].split(" ", 1)[1])
    return client.post("/student/logout", json=body or None, headers={**headers, **csrf_headers(client)})


def test_logout_without_a_device_id_clears_every_device(client, db_session, make_user, auth_headers, csrf_headers):
    """The safe default: push must not keep reaching a device after logout."""
    user = make_user()
    h = _headers(client, auth_headers, csrf_headers, user)
    _register(client, h, "a")
    _register(client, h, "b")

    resp = _logout(client, auth_headers, csrf_headers, user)

    assert resp.status_code == 200
    db_session.expire_all()
    assert PushToken.query.filter_by(user_id=user.id).count() == 0


def test_logout_with_a_device_id_clears_only_that_device(client, db_session, make_user, auth_headers, csrf_headers):
    user = make_user()
    h = _headers(client, auth_headers, csrf_headers, user)
    laptop = _register(client, h, "laptop")
    _register(client, h, "phone")

    resp = _logout(client, auth_headers, csrf_headers, user, push_device_id=laptop)

    assert resp.status_code == 200
    db_session.expire_all()
    assert [r.token for r in PushToken.query.filter_by(user_id=user.id)] == ["phone"]
