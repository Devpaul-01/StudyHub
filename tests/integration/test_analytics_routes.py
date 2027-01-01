"""
tests/integration/test_analytics_routes.py

routes/student/analytics.py had zero test coverage. Covers every route:
GET /analytics/overview, /analytics/activity-heatmap,
/analytics/engagement, /analytics/impact, /analytics/insights,
/analytics/comparison, /analytics/post/<id>, /analytics/weekly-summary,
and /analytics/export.

Redis is unreachable in this test environment (connection refused), and
cache_service fails open on that (treats it as a cache miss, logs a
warning, never raises) -- confirmed by the existing suite's established
pattern elsewhere -- so every route's cache-aside read/write here is
effectively a no-op and each test exercises the real query path, not a
cached result from an earlier test.
"""

import datetime

import pytest

from services.time_utils import utc_today

pytestmark = pytest.mark.integration


def _activity(db_session, user, **overrides):
    from models import UserActivity

    defaults = dict(
        user_id=user.id,
        activity_date=utc_today(),
        posts_created=0,
        comments_created=0,
        threads_joined=0,
        messages_sent=0,
        helpful_count=0,
        activity_score=0,
    )
    defaults.update(overrides)
    row = UserActivity(**defaults)
    db_session.add(row)
    db_session.flush()
    return row


def _post_view(db_session, user, post, **overrides):
    from models import PostView

    defaults = dict(
        user_id=user.id,
        post_id=post.id,
        viewed_at=datetime.datetime.utcnow(),
    )
    defaults.update(overrides)
    row = PostView(**defaults)
    db_session.add(row)
    db_session.flush()
    return row


def _reputation_entry(db_session, user, **overrides):
    from models import ReputationHistory

    defaults = dict(
        user_id=user.id,
        action="test_action",
        points_change=10,
        created_at=datetime.datetime.utcnow(),
        reputation_before=0,
        reputation_after=10,
    )
    defaults.update(overrides)
    row = ReputationHistory(**defaults)
    db_session.add(row)
    db_session.flush()
    return row


def _bookmark(db_session, user, post, **overrides):
    from models import Bookmark

    defaults = dict(post_id=post.id, student_id=user.id)
    defaults.update(overrides)
    row = Bookmark(**defaults)
    db_session.add(row)
    db_session.flush()
    return row


# ============================================================================
# GET /analytics/overview
# ============================================================================

class TestAnalyticsOverview:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/overview")

        assert resp.status_code == 401

    def test_basic_shape_for_new_user(self, client, make_user, auth_headers):
        user = make_user(total_posts=0, reputation=0, login_streak=0)

        resp = client.get("/student/analytics/overview", headers=auth_headers(user))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["hero_stats"]["weekly_views"] == 0
        assert data["current_stats"]["total_posts"] == 0
        assert data["quick_facts"]["department"] is None

    def test_counts_this_weeks_views_and_reputation_change(
        self, client, db_session, make_user, make_post, auth_headers
    ):
        user = make_user()
        post = make_post(user)
        viewer = make_user()
        _post_view(db_session, viewer, post)
        _reputation_entry(db_session, user, points_change=15)

        resp = client.get("/student/analytics/overview", headers=auth_headers(user))

        data = resp.get_json()["data"]
        assert data["hero_stats"]["weekly_views"] == 1
        assert data["hero_stats"]["reputation_change"] == 15

    def test_department_rank_present_with_profile(
        self, client, make_user, make_student_profile, auth_headers
    ):
        user = make_user(reputation=10)
        make_student_profile(user, department="Physics")

        resp = client.get("/student/analytics/overview", headers=auth_headers(user))

        data = resp.get_json()["data"]
        assert data["hero_stats"]["department_rank"] == 1
        assert data["quick_facts"]["department"] == "Physics"


# ============================================================================
# GET /analytics/activity-heatmap
# ============================================================================

class TestActivityHeatmap:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/activity-heatmap")

        assert resp.status_code == 401

    def test_default_90_days_filled_with_zeros(self, client, make_user, auth_headers):
        user = make_user()

        resp = client.get(
            "/student/analytics/activity-heatmap", headers=auth_headers(user)
        )

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["summary"]["total_days"] == 90
        assert len(data["heatmap"]) == 90  # exactly `days` cells, ending today
        assert data["summary"]["active_days"] == 0

    def test_days_param_is_capped_at_365(self, client, make_user, auth_headers):
        user = make_user()

        resp = client.get(
            "/student/analytics/activity-heatmap?days=9000", headers=auth_headers(user)
        )

        data = resp.get_json()["data"]
        assert data["summary"]["total_days"] == 365

    @pytest.mark.parametrize("raw,expected", [("0", 1), ("-5", 1), ("1", 1), ("abc", 90), ("365", 365)])
    def test_days_param_is_clamped_and_window_matches(self, client, make_user, auth_headers, raw, expected):
        user = make_user()

        resp = client.get(
            f"/student/analytics/activity-heatmap?days={raw}", headers=auth_headers(user)
        )

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["summary"]["total_days"] == expected
        assert len(data["heatmap"]) == expected
        assert data["heatmap"][-1]["date"] == utc_today().isoformat()

    def test_includes_recorded_activity_and_intensity_level(
        self, client, db_session, make_user, auth_headers
    ):
        user = make_user()
        _activity(db_session, user, activity_score=20)

        resp = client.get(
            "/student/analytics/activity-heatmap?days=7", headers=auth_headers(user)
        )

        data = resp.get_json()["data"]
        today_entry = next(
            d for d in data["heatmap"] if d["date"] == utc_today().isoformat()
        )
        assert today_entry["score"] == 20
        assert today_entry["level"] == 3
        assert data["summary"]["active_days"] == 1


# ============================================================================
# GET /analytics/engagement
# ============================================================================

class TestEngagementStats:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/engagement")

        assert resp.status_code == 401

    def test_no_posts_no_comments_returns_zeroed_stats(self, client, make_user, auth_headers):
        user = make_user(total_helpful=0)

        resp = client.get("/student/analytics/engagement", headers=auth_headers(user))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["posts"]["total_created"] == 0
        assert data["posts"]["best_post"] is None
        assert data["comments"]["total_created"] == 0
        assert data["threads"]["created"] == 0

    def test_best_post_is_the_highest_combined_score(
        self, client, make_user, make_post, auth_headers
    ):
        user = make_user()
        make_post(
            user, title="Low", positive_reactions_count=1, comments_count=0
        )
        best = make_post(
            user, title="High", positive_reactions_count=10, comments_count=5
        )

        resp = client.get("/student/analytics/engagement", headers=auth_headers(user))

        data = resp.get_json()["data"]
        assert data["posts"]["total_created"] == 2
        assert data["posts"]["best_post"]["id"] == best.id
        assert data["posts"]["best_post"]["title"] == "High"

    def test_comments_marked_as_solution_are_counted(
        self, client, make_user, make_post, make_comment, auth_headers
    ):
        author = make_user()
        post = make_post(author)
        commenter = make_user()
        make_comment(post, commenter, is_solution=True)
        make_comment(post, commenter, is_solution=False)

        resp = client.get("/student/analytics/engagement", headers=auth_headers(commenter))

        data = resp.get_json()["data"]
        assert data["comments"]["total_created"] == 2
        assert data["comments"]["marked_solution"] == 1


# ============================================================================
# GET /analytics/impact
# ============================================================================

class TestImpactMetrics:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/impact")

        assert resp.status_code == 401

    def test_counts_distinct_viewers_excluding_self(
        self, client, db_session, make_user, make_post, auth_headers
    ):
        author = make_user()
        post = make_post(author)
        viewer1 = make_user()
        viewer2 = make_user()
        _post_view(db_session, viewer1, post)
        _post_view(db_session, viewer2, post)
        # The author viewing their own post should not count.
        _post_view(db_session, author, post)

        resp = client.get("/student/analytics/impact", headers=auth_headers(author))

        data = resp.get_json()["data"]
        assert data["impact"]["people_reached"] == 2

    def test_questions_answered_and_solved(
        self, client, make_user, make_post, make_comment, auth_headers
    ):
        asker = make_user()
        question = make_post(asker, post_type="question")
        helper = make_user()
        make_comment(question, helper, is_solution=True)

        resp = client.get("/student/analytics/impact", headers=auth_headers(helper))

        data = resp.get_json()["data"]
        assert data["impact"]["questions_answered"] == 1
        assert data["impact"]["questions_solved"] == 1

    def test_times_bookmarked_excludes_self_bookmarks(
        self, client, db_session, make_user, make_post, auth_headers
    ):
        author = make_user()
        post = make_post(author)
        other = make_user()
        _bookmark(db_session, other, post)
        _bookmark(db_session, author, post, post_id=post.id)

        resp = client.get("/student/analytics/impact", headers=auth_headers(author))

        data = resp.get_json()["data"]
        assert data["impact"]["times_bookmarked"] == 1

    def test_impact_score_is_the_weighted_sum(self, client, make_user, auth_headers):
        user = make_user(total_helpful=2)

        resp = client.get("/student/analytics/impact", headers=auth_headers(user))

        data = resp.get_json()["data"]
        # people_reached=0, questions_solved=0, resources_shared=0,
        # total_helpful=2 -> impact_score = 0 + 0 + 2*5 + 0 = 10
        assert data["impact_score"] == 10


# ============================================================================
# GET /analytics/insights
# ============================================================================

class TestInsights:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/insights")

        assert resp.status_code == 401

    def test_new_user_gets_no_insights(self, client, make_user, auth_headers):
        user = make_user(login_streak=0)

        resp = client.get("/student/analytics/insights", headers=auth_headers(user))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["insights"] == []
        assert "generated_at" in data

    def test_login_streak_consistency_insight(self, client, db_session, make_user, auth_headers):
        user = make_user()
        for offset in range(10):
            _activity(db_session, user, activity_date=utc_today() - datetime.timedelta(days=offset))

        resp = client.get("/student/analytics/insights", headers=auth_headers(user))

        data = resp.get_json()["data"]
        types = [i["type"] for i in data["insights"]]
        assert "consistency" in types

    def test_stale_stored_streak_does_not_trigger_consistency_insight(self, client, make_user, auth_headers):
        # AN-10: login_streak is only updated at login; 10 days stored but no
        # recent activity must not be shown as an active streak.
        user = make_user(login_streak=10)

        resp = client.get("/student/analytics/insights", headers=auth_headers(user))

        types = [i["type"] for i in resp.get_json()["data"]["insights"]]
        assert "consistency" not in types

    def test_best_posting_day_uses_dialect_safe_weekday(
        self, client, make_user, make_post, auth_headers
    ):
        # Regression (AN-01): the weekday/latency SQL used SQLite-only
        # strftime()/julianday() and failed with HTTP 400 on PostgreSQL.
        user = make_user(login_streak=0)
        now = datetime.datetime.utcnow().replace(microsecond=0)
        wednesday = now - datetime.timedelta(days=(now.weekday() - 2) % 7)
        tuesday = wednesday - datetime.timedelta(days=1)
        make_post(user, posted_at=wednesday, positive_reactions_count=4)
        make_post(user, posted_at=tuesday, positive_reactions_count=1)

        resp = client.get("/student/analytics/insights", headers=auth_headers(user))

        assert resp.status_code == 200
        timing = [i for i in resp.get_json()["data"]["insights"] if i["type"] == "timing"]
        assert len(timing) == 1
        assert "4.0 likes on Wednesdays" in timing[0]["message"]
        assert "160% above average" in timing[0]["message"]

    def test_quick_responder_reports_average_latency_in_hours(
        self, client, make_user, make_post, make_comment, auth_headers
    ):
        user = make_user(login_streak=0)
        author = make_user()
        now = datetime.datetime.utcnow().replace(microsecond=0)
        post = make_post(author, posted_at=now - datetime.timedelta(hours=1))
        make_comment(post, user, posted_at=now)

        resp = client.get("/student/analytics/insights", headers=auth_headers(user))

        assert resp.status_code == 200
        quick = [i for i in resp.get_json()["data"]["insights"] if i["title"] == "Quick Responder"]
        assert len(quick) == 1
        assert "1.0 hours" in quick[0]["message"]


# ============================================================================
# GET /analytics/comparison
# ============================================================================

    def test_best_posting_day_names_the_weekday_with_the_most_likes(self, client, make_user, make_post, auth_headers):
        import calendar
        import datetime

        user = make_user()
        quiet = datetime.datetime.utcnow().replace(hour=12, minute=0, second=0, microsecond=0) - datetime.timedelta(days=4)
        busy = quiet - datetime.timedelta(days=1)
        make_post(user, posted_at=quiet, positive_reactions_count=1)
        make_post(user, posted_at=busy, positive_reactions_count=9)

        resp = client.get("/student/analytics/insights", headers=auth_headers(user))

        assert resp.status_code == 200
        timing = [i for i in resp.get_json()["data"]["insights"] if i["type"] == "timing"]
        assert len(timing) == 1
        assert f"on {calendar.day_name[busy.weekday()]}s" in timing[0]["message"]

    def test_quick_replies_produce_an_engagement_insight(self, client, make_user, make_post, make_comment, auth_headers):
        import datetime

        author, replier = make_user(), make_user()
        posted = datetime.datetime.utcnow() - datetime.timedelta(hours=5)
        post = make_post(author, posted_at=posted)
        make_comment(post, replier, posted_at=posted + datetime.timedelta(minutes=30))

        resp = client.get("/student/analytics/insights", headers=auth_headers(replier))

        assert resp.status_code == 200
        assert "engagement" in [i["type"] for i in resp.get_json()["data"]["insights"]]


class TestComparisonStats:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/comparison")

        assert resp.status_code == 401

    def test_handles_zero_platform_average_without_crashing(
        self, client, make_user, auth_headers
    ):
        # This is the only approved user and all its stats are zero, so the
        # platform averages are zero too -- the route must not divide by
        # zero against get_average_user_stats()'s own possibly-zero averages.
        user = make_user(total_posts=0, reputation=0, total_helpful=0, status="approved")

        resp = client.get("/student/analytics/comparison", headers=auth_headers(user))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["your_stats"]["posts"] == 0

    def test_above_average_user_is_flagged_above(self, client, make_user, auth_headers):
        make_user(total_posts=1, reputation=10, total_helpful=1, status="approved")
        star = make_user(total_posts=100, reputation=1000, total_helpful=100, status="approved")

        resp = client.get("/student/analytics/comparison", headers=auth_headers(star))

        data = resp.get_json()["data"]
        assert data["comparison"]["posts"]["status"] == "above"
        assert data["comparison"]["reputation"]["status"] == "above"


# ============================================================================
# GET /analytics/post/<post_id>
# ============================================================================

class TestPostAnalytics:
    def test_requires_auth(self, client, make_user, make_post):
        author = make_user()
        post = make_post(author)

        resp = client.get(f"/student/analytics/post/{post.id}")

        assert resp.status_code == 401

    def test_nonexistent_post_returns_404(self, client, make_user, auth_headers):
        user = make_user()

        resp = client.get("/student/analytics/post/999999", headers=auth_headers(user))

        assert resp.status_code == 404

    def test_other_users_post_looks_identical_to_a_missing_one(self, client, make_user, make_post, auth_headers):
        author = make_user()
        post = make_post(author)
        other = make_user()

        resp = client.get(f"/student/analytics/post/{post.id}", headers=auth_headers(other))
        missing = client.get("/student/analytics/post/999999", headers=auth_headers(other))

        assert resp.status_code == 404
        assert resp.get_json() == missing.get_json()

    def test_own_post_returns_metrics_and_timeline(
        self, client, db_session, make_user, make_post, auth_headers
    ):
        author = make_user()
        post = make_post(
            author, views_count=5, positive_reactions_count=2, comments_count=1
        )
        viewer = make_user()
        _post_view(db_session, viewer, post)

        resp = client.get(f"/student/analytics/post/{post.id}", headers=auth_headers(author))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["post"]["id"] == post.id
        assert data["metrics"]["views"] == 5
        assert data["metrics"]["reactions"] == 2
        assert len(data["timeline"]) == 1
        assert data["timeline"][0]["views"] == 1


# ============================================================================
# GET /analytics/weekly-summary
# ============================================================================

class TestWeeklySummary:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/weekly-summary")

        assert resp.status_code == 401

    def test_summary_reflects_this_weeks_activity(
        self, client, db_session, make_user, make_post, auth_headers
    ):
        user = make_user()
        make_post(user)
        _reputation_entry(db_session, user, points_change=25)

        resp = client.get("/student/analytics/weekly-summary", headers=auth_headers(user))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["summary"]["reputation_earned"] == 25
        assert data["summary"]["posts_created"] == 1
        assert "25" in data["message"]

    def test_old_reputation_entries_are_excluded(
        self, client, db_session, make_user, auth_headers
    ):
        user = make_user()
        old = datetime.datetime.utcnow() - datetime.timedelta(days=30)
        _reputation_entry(db_session, user, points_change=99, created_at=old)

        resp = client.get("/student/analytics/weekly-summary", headers=auth_headers(user))

        data = resp.get_json()["data"]
        assert data["summary"]["reputation_earned"] == 0


# ============================================================================
# GET /analytics/export
# ============================================================================

class TestExportAnalytics:
    def test_requires_auth(self, client):
        resp = client.get("/student/analytics/export")

        assert resp.status_code == 401

    def test_default_overview_export(self, client, make_user, auth_headers):
        user = make_user(total_posts=3, reputation=50)

        resp = client.get("/student/analytics/export", headers=auth_headers(user))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["export_type"] == "overview"
        metrics = {r["metric"]: r["value"] for r in data["records"]}
        assert metrics["Total Posts"] == 3
        assert metrics["Total Reputation"] == 50

    def test_invalid_type_falls_back_to_overview(self, client, make_user, auth_headers):
        user = make_user()

        resp = client.get(
            "/student/analytics/export?type=not-a-real-type", headers=auth_headers(user)
        )

        data = resp.get_json()["data"]
        assert data["export_type"] == "overview"

    def test_activity_export(self, client, db_session, make_user, auth_headers):
        user = make_user()
        _activity(db_session, user, posts_created=2, activity_score=15)

        resp = client.get(
            "/student/analytics/export?type=activity", headers=auth_headers(user)
        )

        data = resp.get_json()["data"]
        assert data["export_type"] == "activity"
        assert len(data["records"]) == 1
        assert data["records"][0]["posts_created"] == 2

    def test_reputation_export(self, client, db_session, make_user, auth_headers):
        user = make_user()
        _reputation_entry(db_session, user, action="post_created", points_change=5)

        resp = client.get(
            "/student/analytics/export?type=reputation", headers=auth_headers(user)
        )

        data = resp.get_json()["data"]
        assert data["export_type"] == "reputation"
        assert data["records"][0]["action"] == "post_created"
        assert data["records"][0]["points_change"] == 5

    def test_posts_export(self, client, make_user, make_post, auth_headers):
        user = make_user()
        make_post(user, title="Exported Post")

        resp = client.get(
            "/student/analytics/export?type=posts", headers=auth_headers(user)
        )

        data = resp.get_json()["data"]
        assert data["export_type"] == "posts"
        assert data["records"][0]["title"] == "Exported Post"


# ============================================================================
# Failure handling (AN-03)
# ============================================================================

class TestAnalyticsFailureHandling:
    @pytest.mark.parametrize("path", [
        "overview", "activity-heatmap", "engagement", "impact", "insights",
        "weekly-summary",
    ])
    def test_unexpected_exception_returns_500_not_400(
        self, client, make_user, auth_headers, monkeypatch, path
    ):
        # Regression (AN-03): server-side failures used to come back as
        # HTTP 400, which hid real outages from monitoring and clients.
        from routes.student import analytics

        def boom(*args, **kwargs):
            raise RuntimeError("simulated backend failure")

        monkeypatch.setattr(analytics.cache_service, "get", boom)
        user = make_user()

        resp = client.get(f"/student/analytics/{path}", headers=auth_headers(user))

        assert resp.status_code == 500
        body = resp.get_json()
        assert body["status"] == "error"
        # The user-facing message must not leak the internal exception text.
        assert "simulated backend failure" not in body["message"]


# ============================================================================
# JSON types + cache writes (AN-04)
# ============================================================================

@pytest.fixture
def cache_redis(monkeypatch):
    """Back cache_service with fakeredis so cache writes can be observed."""
    import fakeredis
    from services import cache_service

    fake = fakeredis.FakeRedis(decode_responses=True)
    monkeypatch.setattr(cache_service, "redis_client", fake)
    return fake


class TestNumericTypesAndCaching:
    def test_comparison_values_are_numbers_and_platform_average_is_cached(
        self, client, make_user, auth_headers, cache_redis
    ):
        # Regression (AN-04): PostgreSQL AVG() returns Decimal, which made
        # the cache write fail silently and the API emit numeric strings.
        me = make_user(total_posts=3, reputation=10, total_helpful=1)
        make_user(total_posts=2, reputation=5, total_helpful=0)

        resp = client.get("/student/analytics/comparison", headers=auth_headers(me))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        values = list(data["average_stats"].items()) + [
            (f"comparison.{key}", entry["multiplier"])
            for key, entry in data["comparison"].items()
        ]
        for key, value in values:
            assert isinstance(value, (int, float)) and not isinstance(value, bool), (
                f"{key} should be a JSON number, got {value!r}"
            )
        assert cache_redis.get("sh:1:an:platform_avg") is not None

    def test_engagement_values_are_numbers_and_payload_is_cached(
        self, client, make_user, make_post, auth_headers, cache_redis
    ):
        user = make_user()
        make_post(user, views_count=7, positive_reactions_count=2, comments_count=1)
        make_post(user, views_count=3, positive_reactions_count=1, comments_count=0)

        resp = client.get("/student/analytics/engagement", headers=auth_headers(user))

        assert resp.status_code == 200
        posts = resp.get_json()["data"]["posts"]
        assert posts["avg_likes_per_post"] == 1.5
        assert posts["avg_views_per_post"] == 5.0
        assert isinstance(posts["total_views"], int)
        assert cache_redis.get(f"sh:1:an:engage:{user.id}") is not None


# ============================================================================
# Platform averages use the right population (AN-06)
# ============================================================================

class TestPlatformAverages:
    def test_average_ignores_non_approved_users(
        self, client, make_user, auth_headers
    ):
        # Regression (AN-06): AVG() had no status filter, so pending users
        # (0 posts) dragged the average of the only approved user down.
        me = make_user(total_posts=10, status="approved")
        for _ in range(3):
            make_user(total_posts=0, status="pending")

        resp = client.get("/student/analytics/comparison", headers=auth_headers(me))

        data = resp.get_json()["data"]
        assert data["average_stats"]["posts"] == 10.0
        assert data["comparison"]["posts"]["multiplier"] == 1.0

    def test_average_connections_is_the_per_user_mean(
        self, client, make_user, make_connection, auth_headers
    ):
        # Regression (AN-06): 2 accepted connections among 4 users means every
        # user has exactly 1 connection. The average was reported as 0.5
        # (each connection was counted once instead of once per endpoint), so
        # an exactly-average user was shown as "2.0x above average".
        a, b, c, d = (make_user(status="approved") for _ in range(4))
        make_connection(a, b)
        make_connection(c, d)

        resp = client.get("/student/analytics/comparison", headers=auth_headers(a))

        data = resp.get_json()["data"]
        assert data["average_stats"]["connections"] == 1.0
        assert data["comparison"]["connections"]["multiplier"] == 1.0


# ============================================================================
# Soft-deleted comments are excluded (AN-16)
# ============================================================================

class TestSoftDeletedComments:
    def test_deleted_comments_do_not_count_in_engagement_or_impact(
        self, client, make_user, make_post, make_comment, auth_headers
    ):
        user = make_user()
        author = make_user()
        question = make_post(author, post_type="question")
        make_comment(question, user, is_solution=True)
        make_comment(question, user, is_solution=True, is_deleted=True)

        engagement = client.get(
            "/student/analytics/engagement", headers=auth_headers(user)
        ).get_json()["data"]
        impact = client.get(
            "/student/analytics/impact", headers=auth_headers(user)
        ).get_json()["data"]

        assert engagement["comments"]["total_created"] == 1
        assert engagement["comments"]["marked_solution"] == 1
        # questions_answered / questions_solved each count only the live comment
        assert impact["impact"]["questions_answered"] == 1
        assert impact["impact"]["questions_solved"] == 1


# ============================================================================
# AN-07: no placeholder metrics or unsupported claims
# ============================================================================

class TestNoPlaceholderMetrics:
    def test_hero_helpful_card_shows_real_lifetime_total(self, client, make_user, auth_headers):
        user = make_user(total_helpful=7)

        resp = client.get("/student/analytics/overview", headers=auth_headers(user))

        assert resp.get_json()["data"]["hero_stats"]["helpful_count"] == 7

    def test_quick_responder_makes_no_percentile_claim(
        self, client, make_user, make_post, make_comment, auth_headers
    ):
        user = make_user(login_streak=0)
        author = make_user()
        now = datetime.datetime.utcnow().replace(microsecond=0)
        post = make_post(author, posted_at=now - datetime.timedelta(hours=1))
        make_comment(post, user, posted_at=now)

        resp = client.get("/student/analytics/insights", headers=auth_headers(user))

        quick = [i for i in resp.get_json()["data"]["insights"] if i["title"] == "Quick Responder"][0]
        assert "%" not in quick["message"] and "faster than" not in quick["message"]

    def test_heatmap_cells_have_only_real_fields(self, client, db_session, make_user, auth_headers):
        user = make_user()
        _activity(db_session, user, posts_created=1, activity_score=5)
        db_session.commit()

        resp = client.get("/student/analytics/activity-heatmap", headers=auth_headers(user))

        for cell in resp.get_json()["data"]["heatmap"]:
            assert set(cell) == {"date", "score", "posts", "comments", "level"}

    def test_impact_has_no_study_buddies_placeholder(self, client, make_user, auth_headers):
        user = make_user()

        resp = client.get("/student/analytics/impact", headers=auth_headers(user))

        assert "study_buddies_helped" not in resp.get_json()["data"]["impact"]

    def test_weekly_summary_has_no_fake_people_helped(self, client, make_user, auth_headers):
        user = make_user()

        resp = client.get("/student/analytics/weekly-summary", headers=auth_headers(user))

        body = resp.get_json()["data"]
        assert "people_helped" not in body["summary"]
        assert "helped" not in body["message"]

    def test_export_activity_has_no_always_zero_columns(self, client, db_session, make_user, auth_headers):
        user = make_user()
        _activity(db_session, user, posts_created=1, activity_score=5)
        db_session.commit()

        resp = client.get("/student/analytics/export?type=activity", headers=auth_headers(user))

        record = resp.get_json()["data"]["records"][0]
        assert set(record) == {"date", "posts_created", "comments_created", "activity_score"}


# ============================================================================
# AN-10: streak is computed from activity, not the stored login counter
# ============================================================================

class TestStreakComputedOnRead:
    def _days(self, db_session, user, offsets):
        for offset in offsets:
            _activity(db_session, user, activity_date=utc_today() - datetime.timedelta(days=offset))
        db_session.commit()

    def test_streak_counts_consecutive_days_ending_today(self, client, db_session, make_user, auth_headers):
        user = make_user(login_streak=99)
        self._days(db_session, user, [0, 1, 2, 4])  # gap at day 3

        resp = client.get("/student/analytics/activity-heatmap", headers=auth_headers(user))

        assert resp.get_json()["data"]["summary"]["current_streak"] == 3

    def test_streak_still_alive_when_last_active_yesterday(self, client, db_session, make_user, auth_headers):
        user = make_user()
        self._days(db_session, user, [1, 2])

        resp = client.get("/student/analytics/overview", headers=auth_headers(user))

        assert resp.get_json()["data"]["current_stats"]["login_streak"] == 2

    def test_stale_stored_counter_shows_zero(self, client, db_session, make_user, auth_headers):
        user = make_user(login_streak=10, last_active=datetime.datetime.utcnow() - datetime.timedelta(days=30))
        self._days(db_session, user, [30, 31, 32])

        heat = client.get("/student/analytics/activity-heatmap", headers=auth_headers(user)).get_json()["data"]
        over = client.get("/student/analytics/overview", headers=auth_headers(user)).get_json()["data"]

        assert heat["summary"]["current_streak"] == 0
        assert over["current_stats"]["login_streak"] == 0


# ============================================================================
# AN-15: rate limit is per user, not per shared IP
# ============================================================================

class TestPerUserRateLimit:
    def test_one_users_burst_does_not_throttle_another_user_on_the_same_ip(
        self, client, make_user, auth_headers
    ):
        heavy, light = make_user(), make_user()
        heavy_headers, light_headers = auth_headers(heavy), auth_headers(light)

        codes = [
            client.get("/student/analytics/post/999999", headers=heavy_headers).status_code
            for _ in range(302)
        ]
        assert codes[-1] == 429  # the heavy user hit the 300/min tier

        resp = client.get("/student/analytics/post/999999", headers=light_headers)
        assert resp.status_code == 404  # not 429: the light user has their own bucket


# ============================================================================
# AN-12: overview cache is invalidated after the commit, not before
# ============================================================================

class TestOverviewCacheInvalidationTiming:
    def test_reader_between_award_and_commit_cannot_cache_stale_data_forever(
        self, client, db_session, make_user, auth_headers, cache_redis
    ):
        from services.reputation_service import award_reputation

        user = make_user(reputation=0)
        db_session.commit()
        headers = auth_headers(user)
        key = f"sh:1:an:overview:{user.id}"

        client.get("/student/analytics/overview", headers=headers)  # warm the cache
        assert cache_redis.get(key) is not None

        award_reputation(user.id, "comment_marked_solution")
        db_session.flush()
        # The old (pre-commit) code deleted the key right here, letting a
        # concurrent reader re-cache stale numbers. The key must survive...
        assert cache_redis.get(key) is not None

        db_session.commit()
        # ...and be dropped as soon as the commit succeeds.
        assert cache_redis.get(key) is None

        fresh = client.get("/student/analytics/overview", headers=headers).get_json()["data"]
        assert fresh["hero_stats"]["reputation_change"] > 0

    def test_rolled_back_award_leaves_cache_untouched(
        self, client, db_session, make_user, auth_headers, cache_redis
    ):
        from services.reputation_service import award_reputation

        user = make_user(reputation=0)
        db_session.commit()
        client.get("/student/analytics/overview", headers=auth_headers(user))
        key = f"sh:1:an:overview:{user.id}"

        award_reputation(user.id, "comment_marked_solution")
        db_session.rollback()
        db_session.commit()

        assert cache_redis.get(key) is not None


# ============================================================================
# AN-19: one population for department standing, NULL-safe ordering, query cost
# ============================================================================

class TestInsightFiltersAndCost:
    def test_department_rank_and_insight_ignore_unapproved_users(
        self, client, db_session, make_user, make_student_profile, auth_headers
    ):
        me = make_user(reputation=10)
        make_student_profile(me, department="Physics")
        # 9 lower-ranked approved classmates -> I'm rank 1 of 10 (top 10%).
        for _ in range(9):
            make_student_profile(make_user(reputation=1), department="Physics")
        # A pending user with more reputation must not push me down in either place
        # (it would make me rank 2 of 11 = top 18%, i.e. no Top Contributor).
        ghost = make_user(reputation=500, status="pending")
        make_student_profile(ghost, department="Physics")
        db_session.commit()

        overview = client.get("/student/analytics/overview", headers=auth_headers(me)).get_json()["data"]
        insights = client.get("/student/analytics/insights", headers=auth_headers(me)).get_json()["data"]["insights"]

        assert overview["hero_stats"]["department_rank"] == 1
        assert any(i["title"] == "Top Contributor" for i in insights)

    def test_best_post_ignores_null_counters(self, client, db_session, make_user, make_post, auth_headers):
        user = make_user()
        make_post(user, title="real winner", positive_reactions_count=4, comments_count=2)
        null_post = make_post(user, title="null counters")
        null_post.positive_reactions_count = None
        null_post.comments_count = None
        db_session.commit()

        resp = client.get("/student/analytics/engagement", headers=auth_headers(user))

        assert resp.get_json()["data"]["posts"]["best_post"]["title"] == "real winner"

    def test_insights_query_count_does_not_explode_with_badges(
        self, app, client, db_session, make_user, make_badge, auth_headers
    ):
        from sqlalchemy import event
        from extensions import db

        user = make_user()
        for i in range(15):
            make_badge(name=f"Badge {i}", criteria={"posts_count": 100 + i})
        db_session.commit()

        statements = []

        def count(conn, cursor, statement, *a):
            statements.append(statement)

        event.listen(db.engine, "before_cursor_execute", count)
        try:
            resp = client.get("/student/analytics/insights", headers=auth_headers(user))
        finally:
            event.remove(db.engine, "before_cursor_execute", count)

        assert resp.status_code == 200
        # Budget: auth + insight queries + at most ~1 query per unearned badge.
        assert len(statements) <= 25 + 2 * 15, f"{len(statements)} queries"


# ============================================================================
# AN-14: export is bounded
# ============================================================================

class TestExportRowCap:
    def test_export_is_capped_and_flags_truncation(self, client, db_session, make_user, make_post, auth_headers, monkeypatch):
        from routes.student import analytics

        monkeypatch.setattr(analytics, "EXPORT_ROW_LIMIT", 3)
        user = make_user()
        for i in range(5):
            make_post(user, title=f"p{i}")
        db_session.commit()

        data = client.get("/student/analytics/export?type=posts", headers=auth_headers(user)).get_json()["data"]

        assert len(data["records"]) == 3
        assert data["truncated"] is True
        assert [r["title"] for r in data["records"]] == ["p4", "p3", "p2"]  # newest first

    def test_small_export_is_not_flagged(self, client, db_session, make_user, make_post, auth_headers):
        user = make_user()
        make_post(user)
        db_session.commit()

        data = client.get("/student/analytics/export?type=posts", headers=auth_headers(user)).get_json()["data"]

        assert len(data["records"]) == 1
        assert data["truncated"] is False


# ============================================================================
# AN-08: Refresh really refreshes (own cache only, with a cooldown)
# ============================================================================

class TestRefreshParam:
    def _warm_then_change(self, client, db_session, user, headers):
        first = client.get("/student/analytics/overview", headers=headers).get_json()["data"]
        user.total_helpful = 41  # not visible until the cached payload is dropped
        db_session.commit()
        return first

    def test_without_refresh_the_cached_payload_is_served(self, client, db_session, make_user, auth_headers, cache_redis):
        user = make_user(total_helpful=1)
        db_session.commit()
        headers = auth_headers(user)

        self._warm_then_change(client, db_session, user, headers)
        again = client.get("/student/analytics/overview", headers=headers).get_json()["data"]

        assert again["hero_stats"]["helpful_count"] == 1

    def test_refresh_recomputes_once_then_cooldown_applies(self, client, db_session, make_user, auth_headers, cache_redis):
        user = make_user(total_helpful=1)
        db_session.commit()
        headers = auth_headers(user)
        self._warm_then_change(client, db_session, user, headers)

        refreshed = client.get("/student/analytics/overview?refresh=1", headers=headers).get_json()["data"]
        assert refreshed["hero_stats"]["helpful_count"] == 41

        user.total_helpful = 99
        db_session.commit()
        throttled = client.get("/student/analytics/overview?refresh=1", headers=headers).get_json()["data"]
        assert throttled["hero_stats"]["helpful_count"] == 41  # cooldown: still the cached copy

    def test_refresh_never_touches_another_users_cache(self, client, db_session, make_user, auth_headers, cache_redis):
        alice, bob = make_user(total_helpful=1), make_user(total_helpful=2)
        db_session.commit()
        client.get("/student/analytics/overview", headers=auth_headers(bob))
        bob_key = f"sh:1:an:overview:{bob.id}"
        assert cache_redis.get(bob_key) is not None

        client.get("/student/analytics/overview?refresh=1", headers=auth_headers(alice))

        assert cache_redis.get(bob_key) is not None
