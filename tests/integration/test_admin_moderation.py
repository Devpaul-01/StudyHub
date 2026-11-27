"""
Integration tests for the moderation queue in routes/admin.py
(GET /admin/moderation/reports, POST .../resolve, POST/GET warnings).

Earlier the moderation routes had no tests at all.
"""

import re

import pytest

pytestmark = pytest.mark.integration

UTC_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")


@pytest.fixture
def make_post_report(db_session):
    from models import PostReport

    def _make(post, reporter, **kwargs):
        kwargs.setdefault("reason", "spam")
        report = PostReport(post_id=post.id, reported_by=reporter.id, **kwargs)
        db_session.add(report)
        db_session.commit()
        return report

    return _make


class TestTimestamps:
    def test_report_timestamps_are_utc_with_a_z_suffix(
        self, client, make_user, make_post, make_post_report, auth_headers
    ):
        mod = make_user(role="moderator", status="approved")
        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        make_post_report(make_post(author, title="t"), reporter)

        resp = client.get("/admin/moderation/reports", headers=auth_headers(mod))

        reported_at = resp.get_json()["data"]["reports"][0]["reported_at"]
        assert UTC_ISO.match(reported_at), reported_at


class TestReportsOutliveTheirContent:
    def test_queue_shows_the_snapshot_after_the_post_is_deleted(
        self, client, db_session, make_user, make_post, make_post_report, auth_headers
    ):
        from models import Post

        mod = make_user(role="moderator", status="approved")
        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="Gone")
        make_post_report(post, reporter, content_snapshot={
            "title": "Gone", "excerpt": "was here", "author_id": author.id})
        db_session.delete(post)
        db_session.commit()

        resp = client.get("/admin/moderation/reports", headers=auth_headers(mod))

        report = resp.get_json()["data"]["reports"][0]
        assert report["content_preview"] == {
            "title": "Gone", "excerpt": "was here", "author_id": author.id, "removed": True}
        assert db_session.get(Post, post.id) is None

    def test_queue_copes_with_a_deleted_reporter(
        self, client, db_session, make_user, make_post, make_post_report, auth_headers
    ):
        mod = make_user(role="moderator", status="approved")
        author = make_user(role="student", status="approved")
        post = make_post(author, title="t")
        report = make_post_report(post, author)
        report.reported_by = None
        db_session.commit()

        resp = client.get("/admin/moderation/reports", headers=auth_headers(mod))

        assert resp.status_code == 200
        assert resp.get_json()["data"]["reports"][0]["reporter"] is None


class TestListingQueue:
    @pytest.fixture
    def staff(self, make_user):
        return make_user(role="moderator", status="approved")

    @pytest.fixture
    def seed(self, db_session, make_user, make_post, make_message):
        """n post reports + m message reports, one minute apart, oldest first."""
        import datetime
        from models import MessageReport, PostReport

        def _seed(posts=0, messages=0, status="pending"):
            author = make_user(role="student", status="approved")
            reporter = make_user(role="student", status="approved")
            base = datetime.datetime(2026, 1, 1, 12, 0, 0)
            made = []
            for i in range(posts):
                post = make_post(author, title=f"post-{i}")
                r = PostReport(post_id=post.id, reported_by=reporter.id, reason="spam",
                               status=status, reported_at=base + datetime.timedelta(minutes=2 * i))
                db_session.add(r); made.append(("post", r))
            for i in range(messages):
                msg = make_message(author, reporter, body=f"msg-{i}")
                r = MessageReport(message_id=msg.id, reported_by=author.id, reason="spam",
                                  status=status, reported_at=base + datetime.timedelta(minutes=2 * i + 1))
                db_session.add(r); made.append(("message", r))
            db_session.commit()
            return made

        return _seed

    def test_pending_queue_is_oldest_first_and_merges_both_tables(
        self, client, staff, seed, auth_headers
    ):
        seed(posts=2, messages=2)

        data = client.get("/admin/moderation/reports", headers=auth_headers(staff)).get_json()["data"]

        assert [r["type"] for r in data["reports"]] == ["post", "message", "post", "message"]
        assert data["pagination"]["total"] == 4

    def test_reviewed_list_is_newest_first(self, client, staff, seed, auth_headers):
        seed(posts=2, messages=2, status="reviewed")

        data = client.get("/admin/moderation/reports?status=reviewed",
                          headers=auth_headers(staff)).get_json()["data"]

        assert [r["type"] for r in data["reports"]] == ["message", "post", "message", "post"]

    def test_pages_are_consistent_across_the_two_tables(self, client, staff, seed, auth_headers):
        seed(posts=5, messages=4)
        seen = []

        for page in (1, 2, 3):
            data = client.get(f"/admin/moderation/reports?per_page=4&page={page}",
                              headers=auth_headers(staff)).get_json()["data"]
            seen.extend((r["type"], r["id"]) for r in data["reports"])
            assert data["pagination"]["total"] == 9
            assert data["pagination"]["pages"] == 3

        assert len(seen) == 9 and len(set(seen)) == 9

    def test_type_and_status_filters(self, client, staff, seed, auth_headers):
        seed(posts=3, messages=2)

        only_posts = client.get("/admin/moderation/reports?type=post",
                                headers=auth_headers(staff)).get_json()["data"]
        reviewed = client.get("/admin/moderation/reports?status=reviewed",
                              headers=auth_headers(staff)).get_json()["data"]

        assert only_posts["pagination"]["total"] == 3
        assert reviewed["pagination"]["total"] == 0

    @pytest.mark.parametrize("query", ["status=bogus", "type=bogus"])
    def test_unknown_filter_values_are_rejected(self, client, staff, auth_headers, query):
        resp = client.get(f"/admin/moderation/reports?{query}", headers=auth_headers(staff))

        assert resp.status_code == 400

    def test_per_page_is_capped(self, client, staff, auth_headers):
        data = client.get("/admin/moderation/reports?per_page=5000",
                          headers=auth_headers(staff)).get_json()["data"]

        assert data["pagination"]["per_page"] == 100

    def test_query_count_does_not_grow_with_report_history(
        self, app, client, staff, seed, auth_headers
    ):
        """The listing used to load every report and look each one up
        separately (34 statements for a one-row page over 30 reports)."""
        from extensions import db
        from sqlalchemy import event

        def statements_for_first_page():
            seen = []
            def count(conn, cursor, statement, params, context, executemany):
                seen.append(statement)
            event.listen(db.engine, "before_cursor_execute", count)
            try:
                resp = client.get("/admin/moderation/reports?per_page=5",
                                  headers=auth_headers(staff))
            finally:
                event.remove(db.engine, "before_cursor_execute", count)
            assert resp.status_code == 200
            return len(seen)

        seed(posts=4, messages=4)
        small = statements_for_first_page()
        seed(posts=60, messages=40)
        large = statements_for_first_page()

        assert large == small


# ============================================================================
# Resolve + warnings
# ============================================================================

def _capture_app_log(app, action):
    """Run action() and return the app logger's messages. caplog cannot be
    used: the application logger does not propagate to the root logger."""
    import logging

    messages = []

    class _Collect(logging.Handler):
        def emit(self, record):
            messages.append(record.getMessage())

    handler = _Collect(level=logging.INFO)
    previous_level = app.logger.level
    app.logger.addHandler(handler)
    app.logger.setLevel(logging.INFO)
    try:
        action()
    finally:
        app.logger.removeHandler(handler)
        app.logger.setLevel(previous_level)
    return messages


@pytest.fixture
def staff_post(client, auth_headers, csrf_headers):
    """POST as a given user with the CSRF header the admin blueprint requires."""
    def _post(user, url, **body):
        return client.post(url, json=body, headers={**auth_headers(user), **csrf_headers(client)})
    return _post


@pytest.fixture
def world(make_user, make_post, make_post_report):
    """moderator + admin, a student author with a post, and a student reporter."""
    class World: ...
    w = World()
    w.mod = make_user(role="moderator", status="approved")
    w.admin = make_user(role="admin", status="approved")
    w.author = make_user(role="student", status="approved")
    w.reporter = make_user(role="student", status="approved")
    w.post = make_post(w.author, title="Reported post", text_content="body")
    w.report = make_post_report(w.post, w.reporter, content_snapshot={
        "title": "Reported post", "excerpt": "body", "author_id": w.author.id})
    w.url = f"/admin/moderation/reports/post/{w.report.id}/resolve"
    return w


class TestResolve:
    def test_no_action_closes_the_report(self, world, staff_post, db_session):
        from models import PostReport, Post

        resp = staff_post(world.mod, world.url, action_taken="no_action", review_notes="fine")

        assert resp.status_code == 200
        report = db_session.get(PostReport, world.report.id)
        assert (report.status, report.reviewed_by, report.action_taken) == ("reviewed", world.mod.id, "no_action")
        assert db_session.get(Post, world.post.id) is not None

    @pytest.mark.parametrize("body", [{}, {"action_taken": ""}, {"action_taken": "ban_forever"},
                                      {"action_taken": "x" * 300}])
    def test_action_must_be_one_of_the_known_actions(self, world, staff_post, body):
        resp = staff_post(world.mod, world.url, **body)

        assert resp.status_code == 400
        assert "action_taken must be one of" in resp.get_json()["message"]

    def test_review_notes_are_length_limited(self, world, staff_post):
        resp = staff_post(world.mod, world.url, action_taken="no_action", review_notes="n" * 2001)

        assert resp.status_code == 400

    def test_unknown_report_and_type(self, world, staff_post):
        assert staff_post(world.mod, "/admin/moderation/reports/post/99999/resolve",
                          action_taken="no_action").status_code == 404
        assert staff_post(world.mod, "/admin/moderation/reports/comment/1/resolve",
                          action_taken="no_action").status_code == 400

    def test_second_resolution_is_a_409_and_keeps_the_first_decision(
        self, world, staff_post, db_session
    ):
        from models import PostReport

        first = staff_post(world.mod, world.url, action_taken="content_removed")
        second = staff_post(world.admin, world.url, action_taken="no_action", review_notes="overwrite")

        assert first.status_code == 200
        assert second.status_code == 409
        db_session.expire_all()
        report = db_session.get(PostReport, world.report.id)
        assert (report.reviewed_by, report.action_taken) == (world.mod.id, "content_removed")
        assert report.review_notes is None

    def test_content_removed_deletes_the_post_but_keeps_the_report(
        self, world, staff_post, db_session, make_user, make_post_report
    ):
        from models import Post, PostReport

        other = make_user(role="student", status="approved")
        sibling = make_post_report(world.post, other, content_snapshot={"title": "Reported post"})

        resp = staff_post(world.mod, world.url, action_taken="content_removed")

        assert resp.status_code == 200
        assert resp.get_json()["data"]["content_preview"]["removed"] is True
        db_session.expire_all()
        assert db_session.get(Post, world.post.id) is None
        resolved = db_session.get(PostReport, world.report.id)
        closed_sibling = db_session.get(PostReport, sibling.id)
        assert resolved.post_id is None and resolved.content_snapshot["title"] == "Reported post"
        assert (closed_sibling.status, closed_sibling.action_taken) == ("reviewed", "content_removed")

    def test_content_removed_on_content_that_is_already_gone_still_resolves(
        self, world, staff_post, db_session
    ):
        db_session.delete(world.post)
        db_session.commit()

        resp = staff_post(world.mod, world.url, action_taken="content_removed")

        assert resp.status_code == 200

    def test_content_removed_hides_a_reported_message_for_everyone(
        self, staff_post, db_session, make_user, make_message
    ):
        from models import Message, MessageReport

        mod = make_user(role="moderator", status="approved")
        sender = make_user(role="student", status="approved")
        receiver = make_user(role="student", status="approved")
        message = make_message(sender, receiver, body="abusive")
        report = MessageReport(message_id=message.id, reported_by=receiver.id, reason="harassment",
                               content_snapshot={"body": "abusive", "sender_id": sender.id})
        db_session.add(report)
        db_session.commit()

        resp = staff_post(mod, f"/admin/moderation/reports/message/{report.id}/resolve",
                          action_taken="content_removed")

        assert resp.status_code == 200
        db_session.expire_all()
        assert db_session.get(Message, message.id).is_deleted is True

    def test_warning_issued_warns_the_author_and_notifies_them(
        self, world, staff_post, db_session
    ):
        from models import Notification, PostReport, UserWarning

        resp = staff_post(world.mod, world.url, action_taken="warning_issued",
                          severity="medium", review_notes="Keep it civil")

        assert resp.status_code == 200
        warning = UserWarning.query.one()
        assert (warning.user_id, warning.issued_by, warning.severity) == (world.author.id, world.mod.id, "medium")
        assert (warning.related_type, warning.related_id) == ("post", world.post.id)
        assert warning.description == "Keep it civil"
        assert resp.get_json()["data"]["warning_id"] == warning.id
        note = Notification.query.filter_by(user_id=world.author.id,
                                            notification_type="moderation_warning").one()
        assert note.related_id == warning.id
        assert db_session.get(PostReport, world.report.id).status == "reviewed"

    def test_warning_issued_for_a_staff_author_is_rejected_and_report_stays_pending(
        self, world, staff_post, db_session, make_user, make_post, make_post_report
    ):
        from models import PostReport, UserWarning

        staffer = make_user(role="admin", status="approved")
        post = make_post(staffer, title="staff post")
        report = make_post_report(post, world.reporter)

        resp = staff_post(world.mod, f"/admin/moderation/reports/post/{report.id}/resolve",
                          action_taken="warning_issued")

        assert resp.status_code == 400
        db_session.expire_all()
        assert db_session.get(PostReport, report.id).status == "pending"
        assert UserWarning.query.count() == 0

    def test_warning_issued_when_the_author_no_longer_exists_is_a_409(
        self, world, staff_post, db_session
    ):
        from models import PostReport

        world.report.content_snapshot = {"title": "x", "author_id": 987654}
        world.report.post_id = None
        db_session.commit()

        resp = staff_post(world.mod, world.url, action_taken="warning_issued")

        assert resp.status_code == 409
        db_session.expire_all()
        assert db_session.get(PostReport, world.report.id).status == "pending"

    def test_resolution_is_written_to_the_audit_log(self, app, world, staff_post):
        lines = _capture_app_log(app, lambda: staff_post(world.mod, world.url, action_taken="no_action"))
        lines = [line for line in lines if "admin_audit" in line]
        assert any(f"event=moderation_resolve actor_id={world.mod.id}" in line
                   and "action=no_action" in line for line in lines), lines


class TestIssueWarning:
    URL = "/admin/moderation/warnings"

    def test_warning_is_created_and_the_user_is_notified(self, world, staff_post):
        from models import Notification, UserWarning

        resp = staff_post(world.mod, self.URL, user_id=world.author.id, reason="Spam",
                          severity="high", expires_in_days=30)

        assert resp.status_code == 201
        warning = UserWarning.query.one()
        assert warning.expires_at is not None and warning.severity == "high"
        assert Notification.query.filter_by(user_id=world.author.id,
                                            notification_type="moderation_warning").count() == 1

    def test_repeating_the_same_warning_does_not_duplicate_it(self, world, staff_post):
        from models import Notification, UserWarning

        first = staff_post(world.mod, self.URL, user_id=world.author.id, reason="Spam")
        second = staff_post(world.mod, self.URL, user_id=world.author.id, reason="Spam")

        assert (first.status_code, second.status_code) == (201, 200)
        assert second.get_json()["data"]["created"] is False
        assert UserWarning.query.count() == 1
        assert Notification.query.filter_by(notification_type="moderation_warning").count() == 1

    def test_only_students_can_be_warned(self, world, staff_post):
        assert staff_post(world.mod, self.URL, user_id=world.mod.id, reason="r").status_code == 400
        assert staff_post(world.mod, self.URL, user_id=world.admin.id, reason="r").status_code == 400

    def test_unknown_user_is_404(self, world, staff_post):
        assert staff_post(world.mod, self.URL, user_id=999999, reason="r").status_code == 404

    @pytest.mark.parametrize("body", [
        {"user_id": "abc", "reason": "r"},
        {"user_id": True, "reason": "r"},
        {"user_id": -4, "reason": "r"},
        {"user_id": 1},                                           # no reason
        {"user_id": 1, "reason": "r" * 201},
        {"user_id": 1, "reason": "r", "severity": "extreme"},
        {"user_id": 1, "reason": "r", "description": "d" * 2001},
        {"user_id": 1, "reason": "r", "expires_in_days": 0},
        {"user_id": 1, "reason": "r", "expires_in_days": 4000},
        {"user_id": 1, "reason": "r", "related_type": "post"},    # type without id
        {"user_id": 1, "reason": "r", "related_id": 3},           # id without type
        {"user_id": 1, "reason": "r", "related_type": "x" * 50, "related_id": 3},
        {"user_id": 1, "reason": "r", "related_type": "post", "related_id": "7"},
    ])
    def test_malformed_input_is_a_400(self, world, staff_post, body):
        assert staff_post(world.mod, self.URL, **body).status_code == 400

    def test_related_content_must_exist_and_belong_to_the_user(
        self, world, staff_post, make_user, make_post
    ):
        other = make_user(role="student", status="approved")
        others_post = make_post(other, title="not theirs")

        missing = staff_post(world.mod, self.URL, user_id=world.author.id, reason="r",
                             related_type="post", related_id=99999)
        wrong_owner = staff_post(world.mod, self.URL, user_id=world.author.id, reason="r",
                                 related_type="post", related_id=others_post.id)
        ok = staff_post(world.mod, self.URL, user_id=world.author.id, reason="r",
                        related_type="post", related_id=world.post.id)

        assert (missing.status_code, wrong_owner.status_code, ok.status_code) == (404, 400, 201)

    def test_history_can_be_limited_to_active_unexpired_warnings(
        self, client, world, db_session, auth_headers
    ):
        import datetime
        from models import UserWarning

        now = datetime.datetime.utcnow()
        db_session.add_all([
            UserWarning(user_id=world.author.id, reason="live", issued_by=world.mod.id),
            UserWarning(user_id=world.author.id, reason="expired", issued_by=world.mod.id,
                        expires_at=now - datetime.timedelta(days=1)),
            UserWarning(user_id=world.author.id, reason="revoked", issued_by=world.mod.id,
                        is_active=False),
        ])
        db_session.commit()
        url = f"/admin/moderation/warnings/{world.author.id}"

        everything = client.get(url, headers=auth_headers(world.mod)).get_json()["data"]
        active = client.get(url + "?active=true", headers=auth_headers(world.mod)).get_json()["data"]

        assert everything["total"] == 3
        assert [w["reason"] for w in active["warnings"]] == ["live"]
        assert {w["reason"]: w["expired"] for w in everything["warnings"]}["expired"] is True
