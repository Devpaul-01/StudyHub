"""Solved-state and options-menu consistency (audit F-23)."""
import pytest
from extensions import db
from models import Comment, Post

pytestmark = pytest.mark.integration
P = "/student"


@pytest.fixture
def H(client, auth_headers, csrf_headers):
    return lambda u: {**auth_headers(u), **csrf_headers(client)}


@pytest.mark.parametrize("ptype,solvable", [("question", True), ("problem", True), ("discussion", False),
                                            ("announcement", False), ("resource", False)])
def test_menu_and_endpoint_agree_on_which_posts_are_solvable(client, make_user, make_post, H, ptype, solvable):
    u = make_user()
    post = make_post(u, post_type=ptype)
    db.session.commit()
    menu = client.get(f"{P}/posts/{post.id}/options-menu", headers=H(u)).get_json()["data"]["permissions"]
    page = client.get(f"{P}/posts/{post.id}", headers=H(u)).get_json()["data"]["permissions"]
    r = client.post(f"{P}/posts/{post.id}/mark-solved", headers=H(u))
    assert menu["can_solve"] is solvable
    assert page["can_mark_solved"] is solvable
    assert (r.status_code == 200) is solvable


def test_options_menu_connection_only_when_accepted(client, make_user, make_post, make_connection, H):
    a, pending, accepted = make_user(), make_user(), make_user()
    post = make_post(a)
    make_connection(pending, a, status="pending")
    make_connection(accepted, a, status="accepted")
    db.session.commit()
    p = client.get(f"{P}/posts/{post.id}/options-menu", headers=H(pending)).get_json()["data"]["author"]
    ok = client.get(f"{P}/posts/{post.id}/options-menu", headers=H(accepted)).get_json()["data"]["author"]
    assert p["connection"] is False and p["connection_status"] == "pending"
    assert ok["connection"] is True and ok["connection_status"] == "accepted"


def test_unmark_solved_clears_everything(client, make_user, make_post, make_comment, H):
    u, h = make_user(), make_user()
    post = make_post(u, post_type="question")
    c = make_comment(post, h)
    db.session.commit()
    client.post(f"{P}/posts/{post.id}/mark-solution", json={"comment_id": c.id}, headers=H(u))
    assert client.post(f"{P}/posts/{post.id}/unmark-solved", headers=H(u)).status_code == 200
    db.session.expire_all()
    p = Post.query.get(post.id)
    assert p.is_solved is False and p.solved_at is None
    assert Comment.query.get(c.id).is_solution is False
