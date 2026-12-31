"""
Reports outlive their content (admin audit ADM-04, ADM-20).

A PostReport used to be a foreign key to the post with no ON DELETE rule, so
any report made the post undeletable by its author. Reports are now detached
from deleted content and keep a snapshot of it. These tests run with SQLite
foreign-key enforcement switched ON (the suite's default is OFF, which is how
the original bug stayed invisible).
"""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

pytestmark = pytest.mark.integration


@pytest.fixture
def enforce_foreign_keys(db_session):
    # PostgreSQL always enforces foreign keys; only SQLite needs switching on.
    if db_session.get_bind().dialect.name != "sqlite":
        yield
        return
    db_session.execute(text("PRAGMA foreign_keys=ON"))
    db_session.commit()
    yield
    db_session.rollback()
    db_session.execute(text("PRAGMA foreign_keys=OFF"))
    db_session.commit()


def _report(client, headers, csrf, post_id, reason="spam"):
    return client.post(
        f"/student/posts/{post_id}/report",
        json={"reason": reason, "description": "d"},
        headers={**headers, **csrf},
    )


class TestPostReportIntake:
    def test_report_stores_a_content_snapshot(
        self, client, make_user, make_post, auth_headers, csrf_headers
    ):
        from models import PostReport

        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="Buy now", text_content="x" * 900)

        resp = _report(client, auth_headers(reporter), csrf_headers(client), post.id)

        assert resp.status_code == 200
        report = PostReport.query.one()
        assert report.content_snapshot["title"] == "Buy now"
        assert report.content_snapshot["author_id"] == author.id
        assert len(report.content_snapshot["excerpt"]) == 500

    def test_second_pending_report_by_same_user_is_409(
        self, client, make_user, make_post, auth_headers, csrf_headers
    ):
        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="t")
        headers, csrf = auth_headers(reporter), csrf_headers(client)

        assert _report(client, headers, csrf, post.id).status_code == 200
        assert _report(client, headers, csrf, post.id).status_code == 409

    def test_database_rejects_a_duplicate_pending_report(
        self, db_session, make_user, make_post
    ):
        """The route's check-then-insert can be raced; the partial unique
        index is what actually closes the gap."""
        from models import PostReport

        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="t")
        db_session.add(PostReport(post_id=post.id, reported_by=reporter.id, reason="spam"))
        db_session.commit()

        db_session.add(PostReport(post_id=post.id, reported_by=reporter.id, reason="spam"))
        with pytest.raises(IntegrityError):
            db_session.commit()
        db_session.rollback()

    def test_reporting_again_after_the_first_report_was_reviewed_is_allowed(
        self, db_session, make_user, make_post
    ):
        from models import PostReport

        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="t")
        db_session.add(PostReport(post_id=post.id, reported_by=reporter.id,
                                  reason="spam", status="reviewed"))
        db_session.add(PostReport(post_id=post.id, reported_by=reporter.id, reason="spam"))
        db_session.commit()

        assert PostReport.query.count() == 2

    def test_malformed_body_is_a_400_not_a_crash(
        self, client, make_user, make_post, auth_headers, csrf_headers
    ):
        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="t")

        resp = client.post(
            f"/student/posts/{post.id}/report",
            data="not json", content_type="text/plain",
            headers={**auth_headers(reporter), **csrf_headers(client)},
        )

        assert resp.status_code == 400
        assert "Reason must be one of" in resp.get_json()["message"]


class TestMessageReportIntake:
    def test_report_stores_a_content_snapshot_and_rejects_duplicates(
        self, client, make_user, make_message, auth_headers, csrf_headers
    ):
        from models import MessageReport

        sender = make_user(role="student", status="approved")
        receiver = make_user(role="student", status="approved")
        message = make_message(sender, receiver, body="you are awful")
        headers, csrf = auth_headers(receiver), csrf_headers(client)
        url = f"/student/messages/report/{message.id}"

        first = client.post(url, json={"reason": "harassment"}, headers={**headers, **csrf})
        second = client.post(url, json={"reason": "harassment"}, headers={**headers, **csrf})

        assert first.status_code == 200
        assert second.status_code == 409
        report = MessageReport.query.one()
        assert report.content_snapshot == {"body": "you are awful", "sender_id": sender.id}


class TestDeletingReportedContent:
    def test_author_can_delete_a_post_that_has_reports(
        self, client, db_session, make_user, make_post, auth_headers, csrf_headers,
        enforce_foreign_keys,
    ):
        from models import Post, PostReport

        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="Reported")
        post_id = post.id
        db_session.add(PostReport(post_id=post_id, reported_by=reporter.id, reason="spam",
                                  status="reviewed", action_taken="no_action",
                                  content_snapshot={"title": "Reported"}))
        db_session.add(PostReport(post_id=post_id, reported_by=author.id, reason="spam",
                                  content_snapshot={"title": "Reported"}))
        db_session.commit()

        resp = client.delete(
            f"/student/posts/{post_id}",
            headers={**auth_headers(author), **csrf_headers(client)},
        )

        assert resp.status_code == 200, resp.get_json()
        db_session.expire_all()
        assert db_session.get(Post, post_id) is None
        reports = PostReport.query.all()
        assert len(reports) == 2
        assert all(r.post_id is None for r in reports)
        assert all(r.content_snapshot["title"] == "Reported" for r in reports)

    def test_database_detaches_reports_even_without_the_orm_cleanup(
        self, db_session, make_user, make_post, enforce_foreign_keys
    ):
        """ON DELETE SET NULL is the safety net for any other code path that
        deletes a post (a raw DELETE here)."""
        from models import PostReport

        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="t")
        db_session.add(PostReport(post_id=post.id, reported_by=reporter.id, reason="spam"))
        db_session.commit()

        db_session.execute(text("DELETE FROM posts WHERE id = :i"), {"i": post.id})
        db_session.commit()

        assert PostReport.query.one().post_id is None

    def test_deleting_a_reporter_keeps_the_report(
        self, db_session, make_user, make_post, enforce_foreign_keys
    ):
        from models import PostReport

        author = make_user(role="student", status="approved")
        reporter = make_user(role="student", status="approved")
        post = make_post(author, title="t")
        db_session.add(PostReport(post_id=post.id, reported_by=reporter.id, reason="spam"))
        db_session.commit()

        db_session.execute(text("DELETE FROM users WHERE id = :i"), {"i": reporter.id})
        db_session.commit()

        report = PostReport.query.one()
        assert report.reported_by is None and report.post_id == post.id

    def test_deleting_a_warned_user_removes_the_warning(
        self, db_session, make_user, enforce_foreign_keys
    ):
        from models import UserWarning

        warned = make_user(role="student", status="approved")
        staff = make_user(role="moderator", status="approved")
        db_session.add(UserWarning(user_id=warned.id, reason="r", issued_by=staff.id))
        db_session.commit()

        db_session.execute(text("DELETE FROM users WHERE id = :i"), {"i": warned.id})
        db_session.commit()

        assert UserWarning.query.count() == 0
