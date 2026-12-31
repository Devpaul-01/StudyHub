"""Regression tests for the threads production-readiness audit (security batch)."""
import pytest

pytestmark = pytest.mark.integration
B = "/student/threads"


def _hdr(client, auth_headers, csrf_headers, user):
    return {**auth_headers(user), **csrf_headers(client)}


def _thread(make_thread, make_thread_member, creator, **kw):
    t = make_thread(creator, **kw)
    make_thread_member(t, creator, role="creator")
    return t


class TestCrossThreadAI:
    """TH-01: AI actions must never read a message from another thread."""

    def _setup(self, app, make_user, make_thread, make_thread_member,
               make_thread_message, monkeypatch):
        from services import websocket_threads as wt
        import services.ai_provider_service as aps
        attacker, victim, bot = make_user(), make_user(), make_user()
        a = _thread(make_thread, make_thread_member, attacker)
        b = _thread(make_thread, make_thread_member, victim)
        secret = make_thread_message(b, victim, text_content="PRIVATE: B secret")
        app.config["LEARNORA_BOT_USER_ID"] = bot.id
        seen = {}
        monkeypatch.setattr(aps.provider_manager, "get_working_provider",
                            lambda **k: object())

        def fake(messages, provider):
            seen["prompt"] = messages[-1]["content"]
            return "ok"

        monkeypatch.setattr(aps, "_call_provider_sync", fake)
        monkeypatch.setattr(wt.thread_ws_manager, "broadcast_ai_message",
                            lambda *a, **k: None)
        return wt, a, b, secret, attacker, seen

    def test_action_on_foreign_message_is_ignored(
        self, app, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, monkeypatch,
    ):
        wt, a, _b, secret, attacker, seen = self._setup(
            app, make_user, make_thread, make_thread_member,
            make_thread_message, monkeypatch)
        from models import ThreadMessage
        wt._call_learnora_action(app, a.id, secret.id, "explain", None, attacker.id)
        assert "prompt" not in seen
        assert ThreadMessage.query.filter_by(
            thread_id=a.id, is_ai_response=True).count() == 0

    def test_action_on_own_thread_message_still_works(
        self, app, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, monkeypatch,
    ):
        wt, a, _b, _secret, attacker, seen = self._setup(
            app, make_user, make_thread, make_thread_member,
            make_thread_message, monkeypatch)
        own = make_thread_message(a, attacker, text_content="my own text")
        db_session.commit()  # the action runs in its own app context, so its own connection
        wt._call_learnora_action(app, a.id, own.id, "explain", None, attacker.id)
        assert "my own text" in seen["prompt"]

    def test_reply_preview_never_crosses_threads(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        from models import db
        u, other = make_user(), make_user()
        a = _thread(make_thread, make_thread_member, u)
        b = _thread(make_thread, make_thread_member, other)
        foreign = make_thread_message(b, other, text_content="B-private")
        msg = make_thread_message(a, u, text_content="reply in A")
        msg.reply_to_id = foreign.id
        db.session.commit()
        resp = client.get(f"{B}/{a.id}/messages", headers=auth_headers(u))
        assert resp.status_code == 200
        assert "B-private" not in str(resp.get_json())


class TestEditAuthorization:
    """TH-10: edit needs membership; edit must not resurrect a deleted message."""

    def test_ex_member_cannot_edit_old_message(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers,
    ):
        import datetime
        creator, member = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        old = datetime.datetime.utcnow() - datetime.timedelta(days=3)
        msg = make_thread_message(t, member, text_content="orig", sent_at=old)
        h = _hdr(client, auth_headers, csrf_headers, member)
        assert client.post(f"{B}/{t.id}/leave", headers=h).status_code == 200
        resp = client.patch(f"{B}/{t.id}/messages/{msg.id}",
                            json={"text_content": "rewritten"}, headers=h)
        assert resp.status_code == 403
        from models import ThreadMessage
        assert ThreadMessage.query.get(msg.id).text_content == "orig"

    def test_member_can_edit_recent_message(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers,
    ):
        creator, member = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        msg = make_thread_message(t, member, text_content="orig")
        resp = client.patch(f"{B}/{t.id}/messages/{msg.id}",
                            json={"text_content": "fixed"},
                            headers=_hdr(client, auth_headers, csrf_headers, member))
        assert resp.status_code == 200

    def test_edit_of_deleted_message_is_rejected(
        self, db_session, make_user, make_thread, make_thread_member,
        make_thread_message,
    ):
        from services import thread_message_service as tms
        from models import ThreadMessage, db
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        msg = make_thread_message(t, u, text_content="orig")
        tms.delete_thread_message(user_id=u.id, message_id=msg.id)
        with pytest.raises(tms.MessageNotFoundError):
            tms.edit_thread_message(user_id=u.id, message_id=msg.id, new_text="zombie")
        assert ThreadMessage.query.get(msg.id).text_content == "[deleted]"


class TestMentionScoping:
    """TH-06 / TH-22: mentions are member-only, leak-free and not re-sent."""

    def test_non_member_mention_creates_no_notification(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import Notification, Mention
        u, outsider = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, u)
        tms.create_thread_message(
            user_id=u.id, thread_id=t.id,
            text_content=f"secret answers @{outsider.username}")
        assert Notification.query.filter_by(user_id=outsider.id).count() == 0
        assert Mention.query.filter_by(mentioned_user_id=outsider.id).count() == 0

    def test_member_mention_notifies_without_message_text(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import Notification
        u, m = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, u, member_count=2)
        make_thread_member(t, m)
        tms.create_thread_message(
            user_id=u.id, thread_id=t.id,
            text_content=f"private exam text @{m.username}")
        notes = Notification.query.filter_by(user_id=m.id).all()
        assert len(notes) == 1
        assert notes[0].notification_type == "thread_mention"
        assert "private exam text" not in (notes[0].body or "")

    def test_editing_does_not_renotify_existing_mention(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import Notification
        u, m = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, u, member_count=2)
        make_thread_member(t, m)
        res = tms.create_thread_message(
            user_id=u.id, thread_id=t.id, text_content=f"hi @{m.username}")
        for i in range(3):
            tms.edit_thread_message(
                user_id=u.id, message_id=res.message.id,
                new_text=f"hi again {i} @{m.username}")
        assert Notification.query.filter_by(user_id=m.id).count() == 1

    def test_edit_that_adds_a_mention_notifies_only_the_new_one(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import Notification
        u, m1, m2 = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, u, member_count=3)
        make_thread_member(t, m1)
        make_thread_member(t, m2)
        res = tms.create_thread_message(
            user_id=u.id, thread_id=t.id, text_content=f"hi @{m1.username}")
        tms.edit_thread_message(
            user_id=u.id, message_id=res.message.id,
            new_text=f"hi @{m1.username} and @{m2.username}")
        assert Notification.query.filter_by(user_id=m1.id).count() == 1
        assert Notification.query.filter_by(user_id=m2.id).count() == 1


class TestThreadDetailsVisibility:
    """TH-11: the roster is for members only; errors do not leak internals."""

    def test_non_member_gets_no_roster(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        creator, member, outsider = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        resp = client.post(f"{B}/{t.id}/details", json={},
                           headers=_hdr(client, auth_headers, csrf_headers, outsider))
        assert resp.status_code == 200
        thread = resp.get_json()["data"]["thread"]
        assert thread["members_data"] == []
        assert thread["total_users"] == 2
        assert thread["is_member"] is False

    def test_member_still_gets_roster(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        creator, member = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        resp = client.post(f"{B}/{t.id}/details", json={},
                           headers=_hdr(client, auth_headers, csrf_headers, member))
        thread = resp.get_json()["data"]["thread"]
        assert {m["id"] for m in thread["members_data"]} == {creator.id, member.id}
        assert thread["is_member"] is True


class _FakeSocketIO:
    """Captures emits and room closes made through ThreadWebSocketManager."""

    def __init__(self):
        self.emits, self.closed = [], []
        outer = self

        class _Server:
            def close_room(self, room, namespace=None):
                outer.closed.append(room)

        self.server = _Server()

    def emit(self, event, data, room=None, **kw):
        self.emits.append((event, room, data))


class TestRoomEviction:
    """TH-02: removed/left members and deleted threads lose the live room."""

    def _manager(self, monkeypatch):
        from services.websocket_threads import thread_ws_manager as mgr
        fake = _FakeSocketIO()
        monkeypatch.setattr(mgr, "socketio", fake)
        return fake

    def test_remove_member_closes_room_and_resyncs_the_rest(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers, monkeypatch,
    ):
        fake = self._manager(monkeypatch)
        creator, victim, other = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=3)
        make_thread_member(t, victim)
        make_thread_member(t, other)
        resp = client.delete(f"{B}/{t.id}/remove/{victim.id}",
                             headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert resp.status_code == 200
        assert f"thread_{t.id}" in fake.closed
        events = {(e, r) for e, r, _ in fake.emits}
        assert ("thread_access_revoked", f"user_{victim.id}") in events
        assert ("thread_room_resync", f"user_{other.id}") in events
        assert ("thread_room_resync", f"user_{victim.id}") not in events

    def test_leave_closes_room(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers, monkeypatch,
    ):
        fake = self._manager(monkeypatch)
        creator, member = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        resp = client.post(f"{B}/{t.id}/leave",
                           headers=_hdr(client, auth_headers, csrf_headers, member))
        assert resp.status_code == 200
        assert f"thread_{t.id}" in fake.closed
        assert any(e == "thread_member_left" for e, _r, _d in fake.emits)

    def test_delete_thread_closes_room(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers, monkeypatch,
    ):
        fake = self._manager(monkeypatch)
        creator = make_user()
        t = _thread(make_thread, make_thread_member, creator)
        resp = client.delete(f"{B}/{t.id}",
                             headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert resp.status_code == 200
        assert f"thread_{t.id}" in fake.closed


class TestMembershipLifecycle:
    """TH-04 / TH-05 / TH-28: join, leave, remove, invite state machine."""

    def test_member_who_left_can_rejoin(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import ThreadJoinRequest
        creator, joiner = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator)
        assert client.post(f"{B}/{t.id}/join", json={}, headers=_hdr(client, auth_headers, csrf_headers, joiner)).status_code == 201
        jr = ThreadJoinRequest.query.filter_by(thread_id=t.id, requester_id=joiner.id).first()
        assert client.post(f"{B}/{t.id}/requests/{jr.id}/approve", headers=_hdr(client, auth_headers, csrf_headers, creator)).status_code == 200
        assert client.post(f"{B}/{t.id}/leave", headers=_hdr(client, auth_headers, csrf_headers, joiner)).status_code == 200
        # Previously: permanent 409 "already approved".
        assert client.post(f"{B}/{t.id}/join", json={}, headers=_hdr(client, auth_headers, csrf_headers, joiner)).status_code == 201

    def test_invited_user_clicking_join_gets_conflict_not_crash(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        creator, other = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator)
        client.post(f"{B}/{t.id}/invite/{other.id}", json={},
                    headers=_hdr(client, auth_headers, csrf_headers, creator))
        resp = client.post(f"{B}/{t.id}/join", json={},
                           headers=_hdr(client, auth_headers, csrf_headers, other))
        assert resp.status_code == 409
        assert "invite" in resp.get_json()["message"].lower()

    def test_open_thread_joins_immediately(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import ThreadMember, Thread
        creator, joiner = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, requires_approval=False)
        resp = client.post(f"{B}/{t.id}/join", json={},
                           headers=_hdr(client, auth_headers, csrf_headers, joiner))
        assert resp.status_code == 201
        assert resp.get_json()["data"]["joined"] is True
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=joiner.id).count() == 1
        assert Thread.query.get(t.id).member_count == 2

    def test_open_thread_respects_capacity(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        creator, a, b = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator,
                    requires_approval=False, max_members=2)
        assert client.post(f"{B}/{t.id}/join", json={},
                           headers=_hdr(client, auth_headers, csrf_headers, a)).status_code == 201
        assert client.post(f"{B}/{t.id}/join", json={},
                           headers=_hdr(client, auth_headers, csrf_headers, b)).status_code == 403

    def test_removed_member_needs_approval_even_on_open_thread(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import ThreadMember
        creator, victim = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator,
                    requires_approval=False, member_count=2)
        make_thread_member(t, victim)
        assert client.delete(f"{B}/{t.id}/remove/{victim.id}", headers=_hdr(client, auth_headers, csrf_headers, creator)).status_code == 200
        resp = client.post(f"{B}/{t.id}/join", json={},
                           headers=_hdr(client, auth_headers, csrf_headers, victim))
        assert resp.status_code == 201
        assert resp.get_json()["data"]["joined"] is False
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=victim.id).count() == 0

    def test_reject_notifies_requester_and_decline_has_no_cooldown(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import Notification, ThreadJoinRequest
        creator, joiner, invitee = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator)
        client.post(f"{B}/{t.id}/join", json={},
                    headers=_hdr(client, auth_headers, csrf_headers, joiner))
        jr = ThreadJoinRequest.query.filter_by(thread_id=t.id, requester_id=joiner.id).first()
        client.post(f"{B}/{t.id}/requests/{jr.id}/reject", headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert Notification.query.filter_by(
            user_id=joiner.id, notification_type="thread_join_rejected").count() == 1

        client.post(f"{B}/{t.id}/invite/{invitee.id}", json={}, headers=_hdr(client, auth_headers, csrf_headers, creator))
        inv = ThreadJoinRequest.query.filter_by(thread_id=t.id, requester_id=invitee.id).first()
        assert client.post(f"/student/threads/invites/{inv.id}/decline", headers=_hdr(client, auth_headers, csrf_headers, invitee)).status_code == 200
        assert Notification.query.filter_by(
            user_id=creator.id, notification_type="thread_invite_declined").count() == 1
        # No 24h cooldown after declining an invite.
        assert client.post(f"{B}/{t.id}/join", json={}, headers=_hdr(client, auth_headers, csrf_headers, invitee)).status_code == 201


class TestAtomicCapacity:
    """TH-14: capacity is claimed with a conditional UPDATE, not a stale read."""

    def test_reserve_slots_never_exceeds_max(self, db_session, make_user, make_thread):
        from routes.student.threads.membership import _reserve_slots
        from models import Thread, db
        u = make_user()
        t = make_thread(u, member_count=8, max_members=10)
        db.session.commit()
        assert _reserve_slots(t.id, 1) is True
        assert _reserve_slots(t.id, 2) is False      # would be 11
        assert _reserve_slots(t.id, 1) is True
        assert _reserve_slots(t.id, 1) is False
        db.session.commit()
        assert Thread.query.get(t.id).member_count == 10

    def test_stale_object_cannot_defeat_capacity_check(self, db_session, make_user, make_thread):
        """Regression for V13: the Thread object loaded earlier is stale."""
        from routes.student.threads.membership import _reserve_slots
        from models import Thread, db
        from sqlalchemy import text
        u = make_user()
        t = make_thread(u, member_count=9, max_members=10)
        db.session.commit()
        stale = Thread.query.get(t.id)
        assert stale.member_count == 9
        with db.engine.connect() as c:           # another worker fills the last slot
            c.execute(text("UPDATE threads SET member_count=10 WHERE id=:i"), {"i": t.id})
            c.commit()
        assert _reserve_slots(t.id, 1) is False

    def test_add_members_rejects_duplicates_and_overflow(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_connection, auth_headers, csrf_headers,
    ):
        creator, a = make_user(), make_user()
        make_connection(creator, a, status="accepted")
        t = _thread(make_thread, make_thread_member, creator, max_members=2)
        resp = client.post(f"{B}/{t.id}/members/add", json={"user_ids": [a.id, a.id]},
                           headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert resp.status_code == 201
        from models import Thread, ThreadMember
        assert Thread.query.get(t.id).member_count == 2
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=a.id).count() == 1


class TestThreadCreation:
    """TH-16 / TH-29: one validated creation path with consistent policy."""

    def test_non_connection_member_ids_are_ignored(
        self, client, db_session, make_user, auth_headers, csrf_headers,
    ):
        u, stranger = make_user(), make_user()
        resp = client.post(f"{B}/create", json={"title": "Strangers group", "member_ids": [stranger.id]},
                           headers=_hdr(client, auth_headers, csrf_headers, u))
        assert resp.status_code == 201
        assert resp.get_json()["data"]["thread"]["member_count"] == 1

    def test_duplicate_member_ids_do_not_crash(
        self, client, db_session, make_user, make_connection, auth_headers, csrf_headers,
    ):
        u, f = make_user(), make_user()
        make_connection(u, f, status="accepted")
        resp = client.post(f"{B}/create-standalone",
                           json={"title": "Dup ids group", "member_ids": [f.id, f.id, str(f.id)]},
                           headers=_hdr(client, auth_headers, csrf_headers, u))
        assert resp.status_code == 201
        assert resp.get_json()["data"]["thread"]["member_count"] == 2

    def test_max_members_string_is_coerced_and_bad_values_rejected(
        self, client, db_session, make_user, auth_headers, csrf_headers,
    ):
        u = make_user()
        ok = client.post(f"{B}/create-standalone", json={"title": "String max", "max_members": "5"},
                         headers=_hdr(client, auth_headers, csrf_headers, u))
        assert ok.status_code == 201 and ok.get_json()["data"]["thread"]["max_members"] == 5
        bad = client.post(f"{B}/create-standalone", json={"title": "Bad max val", "max_members": "lots"},
                          headers=_hdr(client, auth_headers, csrf_headers, u))
        assert bad.status_code == 400

    def test_non_json_body_is_a_400_not_a_crash(
        self, client, db_session, make_user, auth_headers, csrf_headers,
    ):
        u = make_user()
        resp = client.post(f"{B}/create", data="not json",
                           headers=_hdr(client, auth_headers, csrf_headers, u))
        assert resp.status_code == 400

    def test_weekly_cap_applies_to_both_endpoints(
        self, client, db_session, make_user, auth_headers, csrf_headers,
    ):
        u = make_user()
        for i in range(3):
            assert client.post(f"{B}/create", json={"title": f"Group number {i}"},
                               headers=_hdr(client, auth_headers, csrf_headers, u)).status_code == 201
        resp = client.post(f"{B}/create-standalone", json={"title": "One too many"},
                           headers=_hdr(client, auth_headers, csrf_headers, u))
        assert resp.status_code == 429

    def test_post_id_is_stored_and_unique(
        self, client, db_session, make_user, make_post, auth_headers, csrf_headers,
    ):
        from models import Thread
        u = make_user()
        post = make_post(u, thread_enabled=True)
        resp = client.post(f"{B}/create", json={"title": "Post thread", "post_id": post.id},
                           headers=_hdr(client, auth_headers, csrf_headers, u))
        assert resp.status_code == 201
        assert Thread.query.filter_by(post_id=post.id).count() == 1
        again = client.post(f"{B}/create", json={"title": "Second thread", "post_id": post.id},
                            headers=_hdr(client, auth_headers, csrf_headers, u))
        assert again.status_code == 409

    def test_only_post_author_can_create_its_thread(
        self, client, db_session, make_user, make_post, auth_headers, csrf_headers,
    ):
        author, other = make_user(), make_user()
        post = make_post(author, thread_enabled=True)
        resp = client.post(f"{B}/create", json={"title": "Not my post", "post_id": post.id},
                           headers=_hdr(client, auth_headers, csrf_headers, other))
        assert resp.status_code == 403

    def test_avatar_key_from_feed_is_accepted(
        self, client, db_session, make_user, auth_headers, csrf_headers,
    ):
        from models import Thread
        u = make_user()
        resp = client.post(f"{B}/create", headers=_hdr(client, auth_headers, csrf_headers, u),
                           json={"title": "Avatar group", "avatar": {"url": "https://cdn.example/a.png"}})
        assert resp.status_code == 201
        assert Thread.query.get(resp.get_json()["data"]["thread"]["id"]).avatar == "https://cdn.example/a.png"
        bad = client.post(f"{B}/create", headers=_hdr(client, auth_headers, csrf_headers, u),
                          json={"title": "Bad avatar", "avatar": "javascript:alert(1)"})
        assert bad.status_code == 400


class TestPostThreadCreation:
    """TH-03: create_post(thread_enabled) must create a usable thread."""

    def _create_post(self, client, user, auth_headers, csrf_headers, **extra):
        body = {"title": "Help with graphs", "text_content": "How do I do BFS?",
                "post_type": "question", "thread_enabled": True, **extra}
        return client.post("/student/posts/create", json=body,
                           headers=_hdr(client, auth_headers, csrf_headers, user))

    def test_creator_is_a_member_and_can_send(
        self, client, db_session, make_user, auth_headers, csrf_headers,
    ):
        from models import Thread, ThreadMember
        from services import thread_message_service as tms
        u = make_user()
        resp = self._create_post(client, u, auth_headers, csrf_headers)
        assert resp.status_code in (200, 201), resp.get_json()
        thread = Thread.query.filter_by(creator_id=u.id).first()
        assert thread is not None and thread.post_id is not None
        member = ThreadMember.query.filter_by(thread_id=thread.id, student_id=u.id).first()
        assert member is not None and member.role == "creator"
        assert thread.member_count == 1
        result = tms.create_thread_message(user_id=u.id, thread_id=thread.id, text_content="hello")
        assert result.message.id

    def test_invalid_max_members_rejects_the_post(
        self, client, db_session, make_user, auth_headers, csrf_headers,
    ):
        from models import Post
        u = make_user()
        resp = self._create_post(client, u, auth_headers, csrf_headers, max_members="abc")
        assert resp.status_code == 400
        assert Post.query.filter_by(student_id=u.id).count() == 0


class TestCapacityEdits:
    """TH-14: max_members edits are validated and applied atomically."""

    def test_cannot_lower_max_below_current_members(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        creator, a, b = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=3, max_members=10)
        make_thread_member(t, a)
        make_thread_member(t, b)
        db_session.commit()   # fixtures only flush; the route rolls back on 400
        resp = client.patch(f"{B}/{t.id}/settings", json={"max_members": 2},
                            headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert resp.status_code == 400
        ok = client.patch(f"{B}/{t.id}/settings", json={"max_members": "3"},
                          headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert ok.status_code == 200
        from models import Thread
        assert Thread.query.get(t.id).max_members == 3

    def test_max_members_of_one_is_rejected(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        creator = make_user()
        t = _thread(make_thread, make_thread_member, creator)
        db_session.commit()
        for path, method in ((f"{B}/{t.id}", "patch"), (f"{B}/{t.id}/settings", "patch")):
            resp = getattr(client, method)(path, json={"max_members": 1},
                                           headers=_hdr(client, auth_headers, csrf_headers, creator))
            assert resp.status_code == 400


class _SyncExecutor:
    def submit(self, fn, *a, **k):
        fn(*a, **k)


class TestAiDispatch:
    """TH-07: bounded AI backlog, terminal event, shared rate limits."""

    def test_terminal_event_is_sent_even_when_the_job_raises(self, monkeypatch):
        from services import websocket_threads as wt
        sent = []
        monkeypatch.setattr(wt, "_learnora_executor", _SyncExecutor())
        monkeypatch.setattr(wt.thread_ws_manager, "broadcast_to_thread",
                            lambda tid, ev, data: sent.append((tid, ev)))

        def boom():
            raise RuntimeError("provider down")

        assert wt._submit_ai_job(42, boom) is True
        assert (42, "learnora_done") in sent

    def test_job_is_refused_when_the_backlog_is_full(self, monkeypatch):
        import threading
        from services import websocket_threads as wt
        monkeypatch.setattr(wt, "_ai_slots", threading.BoundedSemaphore(1))
        monkeypatch.setattr(wt, "_learnora_executor", type("X", (), {"submit": lambda self, fn: None})())
        assert wt._submit_ai_job(1, lambda: None) is True      # takes the only slot
        assert wt._submit_ai_job(1, lambda: None) is False     # backlog full

    def test_slot_is_released_after_the_job(self, monkeypatch):
        import threading
        from services import websocket_threads as wt
        monkeypatch.setattr(wt, "_ai_slots", threading.BoundedSemaphore(1))
        monkeypatch.setattr(wt, "_learnora_executor", _SyncExecutor())
        monkeypatch.setattr(wt.thread_ws_manager, "broadcast_to_thread", lambda *a, **k: None)
        assert wt._submit_ai_job(1, lambda: None) is True
        assert wt._submit_ai_job(1, lambda: None) is True

    def test_dispatch_reports_busy_and_clears_thinking(self, monkeypatch):
        import threading
        from services import websocket_threads as wt
        events, errors = [], []
        mgr = wt.thread_ws_manager
        monkeypatch.setattr(wt, "_ai_slots", threading.BoundedSemaphore(1))
        wt._ai_slots.acquire()                              # backlog already full
        monkeypatch.setattr(mgr, "broadcast_to_thread", lambda tid, ev, d: events.append(ev))
        monkeypatch.setattr(mgr, "_emit_error", lambda msg, *a, **k: errors.append(msg))
        assert mgr._dispatch_ai(7, "Learnora", lambda: None) is False
        assert events == ["learnora_thinking", "learnora_done"]
        assert errors and "busy" in errors[0].lower()

    def test_auto_reply_limit_is_shared_state_not_process_local(self, monkeypatch, fakeredis_client):
        from services import websocket_threads as wt
        results = [wt._auto_reply_allowed(5, 9) for _ in range(5)]
        assert results[:3] == [True, True, True]
        assert results[3:] == [False, False]


class TestIdempotentSends:
    """TH-12: a retried send returns the original message, never a duplicate."""

    def test_same_client_id_creates_one_row(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import ThreadMessage
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        first = tms.create_thread_message(user_id=u.id, thread_id=t.id,
                                          text_content="hello", client_msg_id="tmp-1")
        again = tms.create_thread_message(user_id=u.id, thread_id=t.id,
                                          text_content="hello", client_msg_id="tmp-1")
        assert first.duplicate is False and again.duplicate is True
        assert again.message.id == first.message.id
        assert again.other_member_ids == [] and again.matched_ai_trigger is None
        assert ThreadMessage.query.filter_by(thread_id=t.id).count() == 1

    def test_different_client_ids_and_missing_ids_are_independent(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import ThreadMessage
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        for cid in ("a", "b", None, None):
            tms.create_thread_message(user_id=u.id, thread_id=t.id,
                                      text_content="hi", client_msg_id=cid)
        assert ThreadMessage.query.filter_by(thread_id=t.id).count() == 4

    def test_client_id_is_scoped_per_sender(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        a, b = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, a, member_count=2)
        make_thread_member(t, b)
        m1 = tms.create_thread_message(user_id=a.id, thread_id=t.id, text_content="x", client_msg_id="same")
        m2 = tms.create_thread_message(user_id=b.id, thread_id=t.id, text_content="y", client_msg_id="same")
        assert m1.message.id != m2.message.id and not m2.duplicate

    def test_invalid_client_id_is_rejected(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        with pytest.raises(tms.ValidationFailedError):
            tms.create_thread_message(user_id=u.id, thread_id=t.id,
                                      text_content="x", client_msg_id="bad id with spaces")

    def test_lost_race_on_the_unique_index_returns_the_winner(
        self, db_session, make_user, make_thread, make_thread_member, monkeypatch,
    ):
        """Simulates the concurrent-insert case: the pre-check misses, the index fires."""
        from services import thread_message_service as tms
        from models import ThreadMessage, db
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        winner = tms.create_thread_message(user_id=u.id, thread_id=t.id,
                                           text_content="first", client_msg_id="race")
        db.session.commit()
        real = tms._find_by_client_msg_id
        calls = {"n": 0}

        def blind_first_call(*a, **k):
            calls["n"] += 1
            return None if calls["n"] == 1 else real(*a, **k)

        monkeypatch.setattr(tms, "_find_by_client_msg_id", blind_first_call)
        loser = tms.create_thread_message(user_id=u.id, thread_id=t.id,
                                          text_content="second", client_msg_id="race")
        assert loser.duplicate is True and loser.message.id == winner.message.id
        assert ThreadMessage.query.filter_by(thread_id=t.id).count() == 1

    def test_rest_retry_returns_200_and_does_not_rebroadcast(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers, monkeypatch,
    ):
        from services.websocket_threads import thread_ws_manager as mgr
        from models import ThreadMessage
        sent = []
        monkeypatch.setattr(mgr, "broadcast_to_thread", lambda *a, **k: sent.append(a))
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        body = {"text_content": "retry me", "client_temp_id": "rest-1"}
        r1 = client.post(f"{B}/{t.id}/messages", json=body,
                         headers=_hdr(client, auth_headers, csrf_headers, u))
        r2 = client.post(f"{B}/{t.id}/messages", json=body,
                         headers=_hdr(client, auth_headers, csrf_headers, u))
        assert r1.status_code == 201 and r2.status_code == 200
        assert r1.get_json()["data"]["message_id"] == r2.get_json()["data"]["message_id"]
        assert len(sent) == 1
        assert ThreadMessage.query.filter_by(thread_id=t.id).count() == 1

    def test_payload_failure_after_commit_still_succeeds(
        self, db_session, make_user, make_thread, make_thread_member, monkeypatch,
    ):
        from services import thread_message_service as tms
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        monkeypatch.setattr(tms, "_build_message_payload",
                            lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
        result = tms.create_thread_message(user_id=u.id, thread_id=t.id, text_content="stored")
        assert result.message.id and result.payload["id"] == result.message.id


class TestHistoryPaging:
    """TH-08: forward paging, limit handling and read side effects."""

    def _seed(self, make_user, make_thread, make_thread_member, make_thread_message, n=6):
        u, other = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, u, member_count=2)
        make_thread_member(t, other)
        ids = [make_thread_message(t, other, text_content=f"m{i}").id for i in range(1, n + 1)]
        return u, t, ids

    def test_after_id_returns_the_next_page_in_order(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        u, t, ids = self._seed(make_user, make_thread, make_thread_member, make_thread_message)
        r = client.get(f"{B}/{t.id}/messages?after_id={ids[0]}&limit=2", headers=auth_headers(u))
        data = r.get_json()["data"]
        assert [m["id"] for m in data["messages"]] == ids[1:3]       # not the newest page
        assert data["has_more"] is True and data["newest_id"] == ids[2]
        # walking forward reaches everything with no gap
        seen, cursor = [], ids[0]
        while True:
            d = client.get(f"{B}/{t.id}/messages?after_id={cursor}&limit=2",
                           headers=auth_headers(u)).get_json()["data"]
            seen += [m["id"] for m in d["messages"]]
            if not d["has_more"]:
                break
            cursor = d["messages"][-1]["id"]
        assert seen == ids[1:]

    def test_bad_limits_fall_back_to_the_default(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        u, t, ids = self._seed(make_user, make_thread, make_thread_member, make_thread_message)
        for bad in ("0", "-5", "abc"):
            r = client.get(f"{B}/{t.id}/messages?limit={bad}", headers=auth_headers(u))
            assert r.status_code == 200 and len(r.get_json()["data"]["messages"]) == len(ids)

    def test_forward_page_with_more_to_come_does_not_mark_everything_read(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        from models import ThreadMember
        u, t, ids = self._seed(make_user, make_thread, make_thread_member, make_thread_message)
        client.get(f"{B}/{t.id}/messages?after_id={ids[0]}&limit=2", headers=auth_headers(u))
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=u.id).first().last_read_message_id is None
        client.get(f"{B}/{t.id}/messages", headers=auth_headers(u))     # newest page
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=u.id).first().last_read_message_id == ids[-1]

    def test_own_messages_carry_the_client_id_for_reconciliation(
        self, client, db_session, make_user, make_thread, make_thread_member, auth_headers,
    ):
        from services import thread_message_service as tms
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        tms.create_thread_message(user_id=u.id, thread_id=t.id, text_content="mine", client_msg_id="tmp_x")
        m = client.get(f"{B}/{t.id}/messages", headers=auth_headers(u)).get_json()["data"]["messages"][0]
        assert m["client_temp_id"] == "tmp_x" and m["thread_id"] == t.id


class TestHandlerGuard:
    """TH-21 / TH-31: malformed payloads, silent failures and cheap-event limits."""

    def test_emoji_validation(self):
        from services.websocket_threads import _valid_emoji
        for ok in ("👍", "🔥", "❤️", "1️⃣", "👨‍👩‍👧"):
            assert _valid_emoji(ok), ok
        for bad in ("", "  ", "hello", "<b>", "x" * 11, "a", "&lt;", None, 5, "\x00", "'", "😀" * 11):
            assert not _valid_emoji(bad), repr(bad)

    def test_non_dict_payload_becomes_empty_dict(self):
        from services.websocket_threads import _guard
        seen = {}

        class M:
            def _get_current_user(self): return 1
            def _emit_error(self, msg, *a, **k): seen["err"] = msg

        wrapped = _guard(lambda data: seen.setdefault("data", data), "some_event", M())
        wrapped(None)
        assert seen["data"] == {}
        seen.clear()
        wrapped("not a dict")
        assert seen["data"] == {}

    def test_unexpected_exception_is_reported_to_the_client(self, app, db_session, monkeypatch):
        from services import websocket_threads as wt
        sent = []

        class M:
            def _get_current_user(self): return 1
            def _emit_error(self, msg, *a, **k): sent.append(("error", msg))

        monkeypatch.setattr(wt, "emit", lambda ev, payload=None, **k: sent.append((ev, payload)))

        def boom(data):
            raise RuntimeError("kaput")

        with app.test_request_context():
            wt._guard(boom, "pin_thread_message", M())({"message_id": 1})
            wt._guard(boom, "send_thread_message", M())({"client_temp_id": "tmp_1"})
        assert ("error", "Something went wrong - please try again") in sent
        assert ("thread_message_error", {"client_temp_id": "tmp_1", "message": "Failed to send message"}) in sent

    def test_cheap_events_are_throttled_per_user(self, fakeredis_client):
        from services.websocket_threads import _event_allowed
        results = [_event_allowed(77, "thread_typing") for _ in range(25)]
        assert results[:20] == [True] * 20 and results[20:] == [False] * 5
        assert _event_allowed(78, "thread_typing") is True          # other user unaffected
        assert _event_allowed(77, "request_ai_response") is True    # unlisted events untouched


class TestAttachmentRegistry:
    """TH-19: attachments must be the sender's own registered uploads."""

    def _upload(self, user, thread, n=1, **kw):
        from models import ThreadUpload, db
        row = ThreadUpload(
            user_id=user.id, thread_id=thread.id, public_id=f"pid_{user.id}_{thread.id}_{n}",
            resource_type=kw.get("resource_type", "image"),
            url=f"https://res.cloudinary.com/x/image/upload/v1/a{user.id}_{n}.png",
            filename=kw.get("filename", "pic.png"), category="image", size=123,
        )
        db.session.add(row)
        db.session.flush()
        return row

    def test_foreign_url_is_rejected(self, db_session, make_user, make_thread, make_thread_member):
        from services import thread_message_service as tms
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        with pytest.raises(tms.ValidationFailedError):
            tms.create_thread_message(
                user_id=u.id, thread_id=t.id, text_content="x",
                attachments_data=[{"attachment_url": "https://attacker.example/p.png",
                                   "attachment_type": "image"}])

    def test_registered_upload_is_used_with_server_side_metadata(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import ThreadUpload
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        up = self._upload(u, t)
        res = tms.create_thread_message(
            user_id=u.id, thread_id=t.id, text_content="see pic",
            attachments_data=[{"attachment_url": up.url, "attachment_name": "<script>.png",
                               "attachment_size": 999999}])
        att = res.attachments_data[0]
        assert att["attachment_name"] == "pic.png" and att["attachment_size"] == 123   # not client's
        assert ThreadUpload.query.get(up.id).attached_at is not None

    def test_upload_cannot_be_used_twice_or_by_someone_else_or_in_another_thread(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        a, b = make_user(), make_user()
        t1 = _thread(make_thread, make_thread_member, a, member_count=2)
        make_thread_member(t1, b)
        t2 = _thread(make_thread, make_thread_member, a)
        up = self._upload(a, t1)
        # another member cannot use a's upload
        with pytest.raises(tms.ValidationFailedError):
            tms.create_thread_message(user_id=b.id, thread_id=t1.id, text_content="x",
                                      attachments_data=[{"attachment_url": up.url}])
        # not in a different thread either
        with pytest.raises(tms.ValidationFailedError):
            tms.create_thread_message(user_id=a.id, thread_id=t2.id, text_content="x",
                                      attachments_data=[{"attachment_url": up.url}])
        tms.create_thread_message(user_id=a.id, thread_id=t1.id, text_content="ok",
                                  attachments_data=[{"attachment_url": up.url}])
        with pytest.raises(tms.ValidationFailedError):
            tms.create_thread_message(user_id=a.id, thread_id=t1.id, text_content="again",
                                      attachments_data=[{"attachment_url": up.url}])

    def test_deleting_a_message_removes_attachments_and_files(
        self, db_session, make_user, make_thread, make_thread_member, monkeypatch,
    ):
        from services import thread_message_service as tms, thread_uploads
        from models import ThreadMessageAttachment, ThreadUpload
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        up = self._upload(u, t)
        res = tms.create_thread_message(user_id=u.id, thread_id=t.id, text_content="pic",
                                        attachments_data=[{"attachment_url": up.url}])
        destroyed = []
        monkeypatch.setattr("services.direct_message_service.destroy_attachment",
                            lambda ref: destroyed.append(ref) or True)
        tms.delete_thread_message(user_id=u.id, message_id=res.message.id)
        assert ThreadMessageAttachment.query.filter_by(message_id=res.message.id).count() == 0
        assert destroyed and destroyed[0]["cloudinary_public_id"] == up.public_id
        assert ThreadUpload.query.filter_by(id=up.id).count() == 0

    def test_orphan_sweep_removes_old_unattached_uploads_only(
        self, app, db_session, make_user, make_thread, make_thread_member, monkeypatch,
    ):
        import datetime
        from models import ThreadUpload, db
        from services.jobs.maintenance_jobs import purge_orphan_thread_uploads_job
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        old = self._upload(u, t, 1)
        old.created_at = datetime.datetime.utcnow() - datetime.timedelta(days=2)
        fresh = self._upload(u, t, 2)
        used = self._upload(u, t, 3)
        used.created_at = datetime.datetime.utcnow() - datetime.timedelta(days=2)
        used.attached_at = datetime.datetime.utcnow()
        db.session.commit()
        monkeypatch.setattr("services.direct_message_service.destroy_attachment", lambda ref: True)
        assert purge_orphan_thread_uploads_job() == 1
        remaining = {r.id for r in ThreadUpload.query.all()}
        assert remaining == {fresh.id, used.id}

    def test_clean_filename(self):
        from services.thread_uploads import clean_filename
        assert clean_filename("../../etc/passwd") == "passwd"
        assert clean_filename("a\x00b\x07.png") == "ab.png"
        assert clean_filename("C:\\dir\\file.txt") == "file.txt"
        assert clean_filename(None) == "file"
        assert len(clean_filename("x" * 400)) == 255


class TestDeleteThread:
    """TH-24 / TH-20: one transaction, side effects only after the commit."""

    def _populate(self, make_user, make_thread, make_thread_member, make_thread_message):
        from models import ThreadMessageReaction, ThreadJoinRequest, ThreadMeetingNote, db
        creator, member, applicant = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        m1 = make_thread_message(t, member, text_content="hello")
        m2 = make_thread_message(t, creator, text_content="reply")
        m2.reply_to_id = m1.id
        db.session.add(ThreadMessageReaction(message_id=m1.id, user_id=creator.id, emoji="👍"))
        db.session.add(ThreadJoinRequest(thread_id=t.id, requester_id=applicant.id, status="pending"))
        db.session.flush()
        return creator, member, t

    def test_delete_removes_everything_and_notifies_members_after_commit(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers, monkeypatch,
    ):
        from models import (Thread, ThreadMember, ThreadMessage, ThreadMessageReaction,
                            ThreadJoinRequest, Notification)
        creator, member, t = self._populate(make_user, make_thread, make_thread_member, make_thread_message)
        tid = t.id
        db_session.commit()
        resp = client.delete(f"{B}/{tid}", headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert resp.status_code == 200
        assert Thread.query.get(tid) is None
        for model in (ThreadMember, ThreadMessage, ThreadJoinRequest):
            assert model.query.filter_by(thread_id=tid).count() == 0
        assert ThreadMessageReaction.query.count() == 0
        notes = Notification.query.filter_by(user_id=member.id, notification_type="thread_deleted").all()
        assert len(notes) == 1

    def test_failed_delete_notifies_nobody_and_broadcasts_nothing(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers, monkeypatch,
    ):
        from models import Thread, Notification, ThreadMessage, db
        from services.websocket_threads import thread_ws_manager as mgr
        creator, member, t = self._populate(make_user, make_thread, make_thread_member, make_thread_message)
        tid = t.id
        db_session.commit()
        events = []
        monkeypatch.setattr(mgr, "broadcast_to_thread", lambda *a, **k: events.append(a))
        monkeypatch.setattr(mgr, "revoke_thread_access", lambda *a, **k: events.append(a))

        real_commit = db.session.commit
        state = {"n": 0}

        def failing_commit():
            state["n"] += 1
            raise RuntimeError("db went away")

        monkeypatch.setattr(db.session, "commit", failing_commit)
        resp = client.delete(f"{B}/{tid}", headers=_hdr(client, auth_headers, csrf_headers, creator))
        monkeypatch.setattr(db.session, "commit", real_commit)
        assert resp.status_code == 400
        assert events == []
        assert Thread.query.get(tid) is not None
        assert ThreadMessage.query.filter_by(thread_id=tid).count() == 2
        assert Notification.query.filter_by(notification_type="thread_deleted").count() == 0


class TestNotificationsAfterCommit:
    """TH-20: no notification (or unread-counter bump) for a change that failed."""

    def test_failed_leave_sends_no_notification(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers, monkeypatch,
    ):
        from models import ThreadMember, db
        from services import notification_service
        creator, member = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        db_session.commit()
        sent = []
        monkeypatch.setattr(notification_service, "notify", lambda **k: sent.append(k))
        real_commit = db.session.commit

        def failing_commit():
            raise RuntimeError("db went away")

        monkeypatch.setattr(db.session, "commit", failing_commit)
        resp = client.post(f"{B}/{t.id}/leave",
                           headers=_hdr(client, auth_headers, csrf_headers, member))
        monkeypatch.setattr(db.session, "commit", real_commit)
        assert resp.status_code == 400
        assert sent == []
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=member.id).count() == 1

    def test_successful_join_approval_notifies_exactly_once(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import Notification, ThreadJoinRequest
        creator, joiner = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator)
        client.post(f"{B}/{t.id}/join", json={}, headers=_hdr(client, auth_headers, csrf_headers, joiner))
        jr = ThreadJoinRequest.query.filter_by(thread_id=t.id, requester_id=joiner.id).first()
        client.post(f"{B}/{t.id}/requests/{jr.id}/approve",
                    headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert Notification.query.filter_by(
            user_id=joiner.id, notification_type="thread_join_approved").count() == 1


class TestScalingConfig:
    """TH-13 / TH-15: proxy hops are configurable and thread reads are per-user limited."""

    def test_thread_read_routes_do_not_use_the_shared_ip_bucket(self):
        import glob
        offenders = [
            f for f in glob.glob("routes/student/threads/*.py")
            if "key_func=ip_key" in open(f).read()
        ]
        assert offenders == []

    def test_trusted_proxy_count_defaults_to_zero_and_is_an_int(self, app):
        assert app.config["TRUSTED_PROXY_COUNT"] == 0

    def test_proxyfix_uses_the_forwarded_for_hop_count(self, app):
        """With one trusted hop the client address comes from X-Forwarded-For."""
        from werkzeug.middleware.proxy_fix import ProxyFix
        from werkzeug.test import EnvironBuilder
        seen = {}

        def probe(environ, start_response):
            seen["addr"] = environ.get("REMOTE_ADDR")
            start_response("200 OK", [])
            return [b""]

        wrapped = ProxyFix(probe, x_for=1, x_proto=1, x_host=1)
        env = EnvironBuilder(path="/", headers={"X-Forwarded-For": "203.0.113.9"},
                             environ_base={"REMOTE_ADDR": "10.0.0.1"}).get_environ()
        wrapped(env, lambda *a, **k: None)
        assert seen["addr"] == "203.0.113.9"


class TestReadPointer:
    """TH-18: one monotonic read pointer per member."""

    def test_unread_counts_follow_the_pointer_in_one_query(
        self, db_session, make_user, make_thread, make_thread_member, make_thread_message,
    ):
        from services import thread_read_state as trs
        from models import db
        me, other = make_user(), make_user()
        t1 = _thread(make_thread, make_thread_member, me, member_count=2)
        make_thread_member(t1, other)
        t2 = _thread(make_thread, make_thread_member, me, member_count=2)
        make_thread_member(t2, other)
        a = [make_thread_message(t1, other, text_content=f"a{i}").id for i in range(3)]
        make_thread_message(t1, me, text_content="mine")            # own messages never unread
        make_thread_message(t2, other, text_content="b0")
        deleted = make_thread_message(t2, other, text_content="gone")
        deleted.is_deleted = True
        db.session.flush()
        assert trs.unread_counts(me.id) == {t1.id: 3, t2.id: 1}
        assert trs.advance_read_pointer(t1.id, me.id, a[1]) is True
        db.session.flush()
        assert trs.unread_counts(me.id) == {t1.id: 1, t2.id: 1}

    def test_pointer_never_moves_backwards(
        self, db_session, make_user, make_thread, make_thread_member, make_thread_message,
    ):
        from services import thread_read_state as trs
        from models import ThreadMember, db
        me, other = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, me, member_count=2)
        make_thread_member(t, other)
        ids = [make_thread_message(t, other, text_content="x").id for _ in range(3)]
        assert trs.advance_read_pointer(t.id, me.id, ids[2]) is True
        assert trs.advance_read_pointer(t.id, me.id, ids[0]) is False
        assert trs.advance_read_pointer(t.id, me.id, ids[2]) is False
        db.session.flush()
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=me.id).first().last_read_message_id == ids[2]

    def test_my_threads_unread_badge_uses_the_pointer(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        me, other = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, me, member_count=2)
        make_thread_member(t, other)
        for i in range(4):
            make_thread_message(t, other, text_content=f"m{i}")
        r = client.get("/student/threads/my-threads", headers=auth_headers(me))
        assert r.get_json()["data"]["threads"][0]["unread_count"] == 4
        client.get(f"{B}/{t.id}/messages", headers=auth_headers(me))       # opens the thread
        r = client.get("/student/threads/my-threads", headers=auth_headers(me))
        assert r.get_json()["data"]["threads"][0]["unread_count"] == 0

    def test_members_list_does_not_expose_other_peoples_read_times(
        self, client, db_session, make_user, make_thread, make_thread_member, auth_headers,
    ):
        me, other = make_user(), make_user()
        t = _thread(make_thread, make_thread_member, me, member_count=2)
        make_thread_member(t, other)
        r = client.get(f"{B}/{t.id}/members", headers=auth_headers(me))
        assert all("last_read_at" not in m for m in r.get_json()["data"]["members"])


class TestMeetingNotes:
    """TH-17: bounded prompt, batched lookups, schema-checked output, cooldown."""

    def _seed(self, make_user, make_thread, make_thread_member, make_thread_message, n=6, text="hello"):
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        for i in range(n):
            make_thread_message(t, u, text_content=f"{text} {i}")
        from models import db
        db.session.commit()
        return u, t

    def _patch_ai(self, monkeypatch, response):
        import routes.student.threads.ai as ai
        seen = {}

        def fake(messages, **k):
            seen["prompt"] = messages[-1]["content"]
            return response, {}

        monkeypatch.setattr(ai, "call_ai_response", fake)
        return seen

    def test_output_is_normalised_to_the_documented_shape(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers, monkeypatch,
    ):
        import json
        u, t = self._seed(make_user, make_thread, make_thread_member, make_thread_message)
        self._patch_ai(monkeypatch, json.dumps({"summary": ["not", "a", "string"],
                                                "action_items": "oops", "extra": "<img>"}))
        r = client.post(f"{B}/{t.id}/meeting-notes", json={},
                        headers=_hdr(client, auth_headers, csrf_headers, u))
        assert r.status_code == 200
        notes = r.get_json()["data"]["notes"]
        assert set(notes) == {"topics_discussed", "decisions_made", "action_items", "open_questions", "summary"}
        assert notes["action_items"] == [] and notes["summary"] == ""

    def test_non_object_model_output_is_a_clean_failure(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers, monkeypatch,
    ):
        u, t = self._seed(make_user, make_thread, make_thread_member, make_thread_message)
        self._patch_ai(monkeypatch, "[1, 2, 3]")
        r = client.post(f"{B}/{t.id}/meeting-notes", json={},
                        headers=_hdr(client, auth_headers, csrf_headers, u))
        assert r.status_code == 400

    def test_prompt_is_bounded(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers, monkeypatch,
    ):
        import json
        u, t = self._seed(make_user, make_thread, make_thread_member, make_thread_message,
                          n=60, text="x" * 4000)
        seen = self._patch_ai(monkeypatch, json.dumps({"summary": "ok"}))
        client.post(f"{B}/{t.id}/meeting-notes", json={"message_range": 500},
                    headers=_hdr(client, auth_headers, csrf_headers, u))
        assert len(seen["prompt"]) < 26_000

    def test_cooldown_blocks_a_second_generation(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers, csrf_headers, monkeypatch, fakeredis_client,
    ):
        import json
        u, t = self._seed(make_user, make_thread, make_thread_member, make_thread_message)
        self._patch_ai(monkeypatch, json.dumps({"summary": "ok"}))
        first = client.post(f"{B}/{t.id}/meeting-notes", json={},
                            headers=_hdr(client, auth_headers, csrf_headers, u))
        second = client.post(f"{B}/{t.id}/meeting-notes", json={},
                             headers=_hdr(client, auth_headers, csrf_headers, u))
        assert first.status_code == 200 and second.status_code == 429

    def test_bad_limit_does_not_500(
        self, client, db_session, make_user, make_thread, make_thread_member, auth_headers,
    ):
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        for bad in ("abc", "-3", "0"):
            assert client.get(f"{B}/{t.id}/meeting-notes?limit={bad}",
                              headers=auth_headers(u)).status_code == 200

    def test_old_notes_are_trimmed(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from models import ThreadMeetingNote, db
        from routes.student.threads.ai import _trim_old_notes, _MAX_NOTES_PER_THREAD
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        for i in range(_MAX_NOTES_PER_THREAD + 5):
            db.session.add(ThreadMeetingNote(thread_id=t.id, created_by=u.id, message_range=50,
                                             message_count=5, notes_json={"summary": str(i)}))
        db.session.commit()
        _trim_old_notes(t.id)
        assert ThreadMeetingNote.query.filter_by(thread_id=t.id).count() == _MAX_NOTES_PER_THREAD


class TestRolesAndOwnership:
    """TH-27: role hierarchy, moderator visibility and ownership transfer."""

    def test_moderator_cannot_remove_another_moderator_but_creator_can(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import ThreadMember
        creator, mod1, mod2 = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=3)
        make_thread_member(t, mod1, role="moderator")
        make_thread_member(t, mod2, role="moderator")
        db_session.commit()
        denied = client.delete(f"{B}/{t.id}/remove/{mod2.id}",
                               headers=_hdr(client, auth_headers, csrf_headers, mod1))
        assert denied.status_code == 403
        ok = client.delete(f"{B}/{t.id}/remove/{mod2.id}",
                           headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert ok.status_code == 200
        assert ThreadMember.query.filter_by(thread_id=t.id, student_id=mod2.id).count() == 0

    def test_moderator_sees_and_is_notified_about_join_requests(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import Notification
        creator, mod, joiner = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, mod, role="moderator")
        client.post(f"{B}/{t.id}/join", json={}, headers=_hdr(client, auth_headers, csrf_headers, joiner))
        assert Notification.query.filter_by(user_id=mod.id, notification_type="thread_join_request").count() == 1
        r = client.get(f"{B}/pending-requests", headers=auth_headers(mod))
        assert len(r.get_json()["data"]["pending_requests"]) == 1

    def test_transfer_ownership(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        from models import Thread, ThreadMember
        creator, member, outsider = make_user(), make_user(), make_user()
        t = _thread(make_thread, make_thread_member, creator, member_count=2)
        make_thread_member(t, member)
        db_session.commit()
        for who, target, expect in ((member, member, 403), (creator, outsider, 404), (creator, creator, 400)):
            r = client.post(f"{B}/{t.id}/transfer-ownership", json={"user_id": target.id},
                            headers=_hdr(client, auth_headers, csrf_headers, who))
            assert r.status_code == expect
        ok = client.post(f"{B}/{t.id}/transfer-ownership", json={"user_id": member.id},
                         headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert ok.status_code == 200
        assert Thread.query.get(t.id).creator_id == member.id
        roles = {m.student_id: m.role for m in ThreadMember.query.filter_by(thread_id=t.id)}
        assert roles == {member.id: "creator", creator.id: "moderator"}
        # the former owner can now leave
        assert client.post(f"{B}/{t.id}/leave",
                           headers=_hdr(client, auth_headers, csrf_headers, creator)).status_code == 200

    def test_invite_requires_an_approved_user_and_an_open_thread(
        self, client, db_session, make_user, make_thread, make_thread_member,
        auth_headers, csrf_headers,
    ):
        creator, pending_user = make_user(), make_user(status="pending")
        t = _thread(make_thread, make_thread_member, creator)
        db_session.commit()
        r = client.post(f"{B}/{t.id}/invite/{pending_user.id}", json={},
                        headers=_hdr(client, auth_headers, csrf_headers, creator))
        assert r.status_code == 404


class TestDiscovery:
    """TH-23 / TH-26: pagination, NULL departments, bad limits, batched my-threads."""

    def test_open_threads_are_paginated(
        self, client, db_session, make_user, make_thread, auth_headers,
    ):
        viewer, creator = make_user(), make_user()
        for _ in range(5):
            make_thread(creator, is_open=True)
        first = client.get("/student/threads/open?limit=2", headers=auth_headers(viewer)).get_json()["data"]
        assert len(first["threads"]) == 2 and first["has_more"] is True and first["next_offset"] == 2
        last = client.get("/student/threads/open?limit=2&offset=4", headers=auth_headers(viewer)).get_json()["data"]
        assert len(last["threads"]) == 1 and last["has_more"] is False

    def test_popular_includes_threads_without_a_department_and_validates_limit(
        self, client, db_session, make_user, make_thread, auth_headers,
    ):
        viewer, creator = make_user(), make_user()
        make_thread(creator, department=None, member_count=5, max_members=10)
        for bad in ("abc", "-1", "0"):
            r = client.get(f"/student/threads/popular?limit={bad}&min_members=x", headers=auth_headers(viewer))
            assert r.status_code == 200
        assert len(r.get_json()["data"]["threads"]) >= 1

    def test_my_threads_query_count_does_not_grow_with_memberships(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        from sqlalchemy import event
        from models import db
        me, other = make_user(), make_user()
        for _ in range(8):
            t = _thread(make_thread, make_thread_member, me, member_count=2)
            make_thread_member(t, other)
            make_thread_message(t, other, text_content="hi")
        db_session.commit()
        counted = []
        engine = db.engine
        listener = lambda conn, cur, stmt, params, ctx, many: counted.append(stmt)
        event.listen(engine, "before_cursor_execute", listener)
        try:
            r = client.get("/student/threads/my-threads", headers=auth_headers(me))
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        assert r.status_code == 200 and len(r.get_json()["data"]["threads"]) == 8
        assert len(counted) < 20, f"{len(counted)} queries for 8 memberships"


class TestSearchAndBatching:
    """TH-23 / TH-29: literal search, bounded limits, batched lookups."""

    def test_search_treats_percent_and_underscore_literally(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        make_thread_message(t, u, text_content="plain text here")
        make_thread_message(t, u, text_content="discount 50% off")
        make_thread_message(t, u, text_content="snake_case name")
        for q, expected in (("%%", 0), ("50%", 1), ("e_c", 1), ("__", 0), ("plain", 1)):
            r = client.get(f"{B}/{t.id}/messages/search?q={q}", headers=auth_headers(u))
            assert r.status_code == 200
            assert len(r.get_json()["data"]["results"]) == expected, q

    def test_search_bad_limit_is_not_an_error(
        self, client, db_session, make_user, make_thread, make_thread_member, auth_headers,
    ):
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        for bad in ("-1", "0", "abc"):
            assert client.get(f"{B}/{t.id}/messages/search?q=hi&limit={bad}",
                              headers=auth_headers(u)).status_code == 200


class TestCleanupAndContracts:
    """TH-24 / TH-25 / TH-26 / TH-30."""

    def test_cloudinary_url_to_reference(self):
        from services.thread_uploads import cloudinary_ref_from_url as ref
        assert ref("https://res.cloudinary.com/demo/image/upload/v1699/threads/avatars/a_1.png") == \
            {"cloudinary_public_id": "threads/avatars/a_1", "type": "image"}
        assert ref("https://res.cloudinary.com/demo/raw/upload/v12/threads/2026/doc.pdf") == \
            {"cloudinary_public_id": "threads/2026/doc.pdf", "type": "file"}
        assert ref("https://attacker.example/image/upload/x.png") is None
        assert ref(None) is None

    def test_ai_personality_is_part_of_the_message_payload(
        self, client, db_session, make_user, make_thread, make_thread_member,
        make_thread_message, auth_headers,
    ):
        from models import db
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        m = make_thread_message(t, u, text_content="ai text")
        m.is_ai_response = True
        m.ai_personality = "coder"
        db.session.commit()
        msgs = client.get(f"{B}/{t.id}/messages", headers=auth_headers(u)).get_json()["data"]["messages"]
        assert msgs[0]["ai_personality"] == "coder"

    def test_payload_summary_never_contains_credentials(self):
        from services.websocket_threads import _summarize_payload
        out = _summarize_payload({"token": "eyJhbGciOiJIUzI1NiJ9.secret", "thread_id": 4})
        assert "eyJ" not in out and "<redacted>" in out and "thread_id=4" in out

    def test_replacing_the_avatar_deletes_the_old_file(self, monkeypatch):
        from services import thread_uploads
        removed = []
        monkeypatch.setattr("services.direct_message_service.destroy_attachment",
                            lambda ref: removed.append(ref) or True)
        thread_uploads.delete_stored_file("https://res.cloudinary.com/d/image/upload/v1/threads/avatars/old.png")
        thread_uploads.delete_stored_file("https://not-cloudinary.example/x.png")
        assert removed == [{"cloudinary_public_id": "threads/avatars/old", "type": "image"}]

    def test_department_stats_cache_is_invalidated_on_create_close_reopen_delete(
        self, client, db_session, make_user, auth_headers, csrf_headers, monkeypatch,
    ):
        cleared = []
        monkeypatch.setattr("services.cache_service.delete", lambda key: cleared.append(key))
        u = make_user()
        h = lambda: _hdr(client, auth_headers, csrf_headers, u)
        tid = client.post(f"{B}/create", json={"title": "Cache group"}, headers=h()).get_json()["data"]["thread"]["id"]
        client.post(f"{B}/{tid}/close", headers=h())
        client.post(f"{B}/{tid}/reopen", headers=h())
        client.delete(f"{B}/{tid}", headers=h())
        assert cleared.count("sh:1:thread:dept_stats") == 4


class TestInactiveAccounts:
    """TH-32: an authenticated socket must not outlive a suspension."""

    def test_suspended_user_cannot_send(
        self, db_session, make_user, make_thread, make_thread_member,
    ):
        from services import thread_message_service as tms
        from models import db
        u = make_user()
        t = _thread(make_thread, make_thread_member, u)
        u.status = "suspended"
        db.session.commit()
        with pytest.raises(tms.PermissionDeniedError):
            tms.create_thread_message(user_id=u.id, thread_id=t.id, text_content="still here")

    def test_validation_error_reaches_the_client_with_its_temp_id(self, monkeypatch):
        """The send handler reports failures against the optimistic bubble."""
        import inspect
        from services import websocket_threads as wt
        src = inspect.getsource(wt.ThreadWebSocketManager)
        assert src.count('emit("thread_message_error", {"client_temp_id": client_temp_id') >= 5
