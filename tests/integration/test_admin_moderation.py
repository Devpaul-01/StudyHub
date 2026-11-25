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
