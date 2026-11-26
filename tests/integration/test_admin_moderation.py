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
