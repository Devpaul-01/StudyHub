"""
tests/integration/test_admin_routes.py

routes/admin.py has four endpoints (health, scheduler status, AI
provider status, manual reconciliation trigger) and, per the module's
own docstring, is the first real consumer of admin_required
(role_required("admin", "system")) — previously untested at every
level: zero unit tests, zero integration tests, nothing exercising the
admin/system role gate at all.

admin_bp is registered as a sibling top-level blueprint, NOT nested
inside student_bp (see that module's docstring). It has its own
before_request (routes/admin.py::enforce_admin_csrf) that applies the same
double-submit check student_bp uses, so every POST below sends csrf_headers.

All four routes are GET except /reconciliation/run (POST).
"""

import pytest

pytestmark = pytest.mark.integration


# ============================================================================
# ROLE GATE — admin_required = role_required("admin", "system")
# ============================================================================

class TestAdminRoleGate:
    def test_health_rejects_unauthenticated_request(self, client):
        resp = client.get("/admin/health")
        assert resp.status_code == 401

    def test_health_rejects_plain_student_role(self, client, make_user, auth_headers):
        student = make_user(role="student", status="approved")
        headers = auth_headers(student)

        resp = client.get("/admin/health", headers=headers)

        assert resp.status_code == 403

    def test_health_allows_admin_role(self, client, make_user, auth_headers):
        admin = make_user(role="admin", status="approved")
        headers = auth_headers(admin)

        resp = client.get("/admin/health", headers=headers)

        assert resp.status_code == 200

    def test_health_allows_system_role(self, client, make_user, auth_headers):
        """
        admin_required accepts both "admin" and "system" — per the
        module's own comment, "system" is kept alongside "admin" since
        that was the original (previously-dead) inline check's role set.
        """
        system_account = make_user(role="system", status="approved")
        headers = auth_headers(system_account)

        resp = client.get("/admin/health", headers=headers)

        assert resp.status_code == 200

    def test_scheduler_status_rejects_non_admin(self, client, make_user, auth_headers):
        student = make_user(role="student", status="approved")
        resp = client.get("/admin/scheduler", headers=auth_headers(student))
        assert resp.status_code == 403

    def test_ai_providers_rejects_non_admin(self, client, make_user, auth_headers):
        student = make_user(role="student", status="approved")
        resp = client.get("/admin/ai-providers", headers=auth_headers(student))
        assert resp.status_code == 403

    def test_reconciliation_run_rejects_non_admin(self, client, make_user, auth_headers, csrf_headers):
        student = make_user(role="student", status="approved")
        resp = client.post("/admin/reconciliation/run", headers={**auth_headers(student), **csrf_headers(client)})
        assert resp.status_code == 403

    def test_reconciliation_run_requires_a_csrf_token(self, client, make_user, auth_headers):
        """A privileged POST authenticated only by credentials (no
        double-submit token) is rejected before it reaches the route."""
        admin = make_user(role="admin", status="approved")

        resp = client.post("/admin/reconciliation/run", headers=auth_headers(admin))

        assert resp.status_code == 403
        assert "CSRF" in resp.get_json()["message"]

    def test_cookie_authenticated_post_without_a_token_is_rejected(self, client, make_user):
        from routes.student.helpers import _build_access_token

        admin = make_user(role="admin", status="approved")
        client.set_cookie("access_token", _build_access_token(admin))

        resp = client.post("/admin/reconciliation/run")

        assert resp.status_code == 403

    def test_mismatched_csrf_token_is_rejected(self, client, make_user, auth_headers):
        admin = make_user(role="admin", status="approved")
        client.set_cookie("csrf_token", "cookie-value")

        resp = client.post(
            "/admin/reconciliation/run",
            headers={**auth_headers(admin), "X-CSRF-Token": "different-value"},
        )

        assert resp.status_code == 403

    def test_reads_do_not_need_a_csrf_token(self, client, make_user, auth_headers):
        admin = make_user(role="admin", status="approved")

        assert client.get("/admin/health", headers=auth_headers(admin)).status_code == 200


# ============================================================================
# GET /admin/health
# ============================================================================

class TestAdminHealth:
    def test_returns_database_and_redis_connectivity(self, client, make_user, auth_headers):
        admin = make_user(role="admin", status="approved")

        resp = client.get("/admin/health", headers=auth_headers(admin))

        body = resp.get_json()
        assert body["status"] == "success"
        data = body["data"]
        assert "database" in data
        assert "connected" in data["database"]
        assert "redis" in data
        assert "connected" in data["redis"]

    def test_database_connected_true_against_real_test_db(self, client, make_user, auth_headers):
        """The route runs `SELECT 1` against the real (SQLite) session —
        against a healthy test DB this must report connected."""
        admin = make_user(role="admin", status="approved")

        resp = client.get("/admin/health", headers=auth_headers(admin))

        assert resp.get_json()["data"]["database"]["connected"] is True

    def test_includes_email_configured_rate_limiter_storage_and_environment_fields(
        self, client, make_user, auth_headers
    ):
        admin = make_user(role="admin", status="approved")

        resp = client.get("/admin/health", headers=auth_headers(admin))

        data = resp.get_json()["data"]
        assert "email_configured" in data
        assert data["rate_limiter_storage"] in ("redis", "memory")
        assert "environment" in data


# ============================================================================
# GET /admin/scheduler
# ============================================================================

class TestAdminSchedulerStatus:
    def test_reports_not_running_under_test_config(self, client, make_user, auth_headers):
        """
        The integration app fixture sets SCHEDULER_ENABLED=false (see
        this suite's conftest), so the local scheduler is not running. The
        job list is still returned (it is shared state, not this instance's
        scheduler), with no next_run_time and no recorded runs.
        """
        admin = make_user(role="admin", status="approved")

        resp = client.get("/admin/scheduler", headers=auth_headers(admin))

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["running"] is False
        assert data["instance_runs_scheduler"] is False
        assert {j["id"] for j in data["jobs"]} == set(__import__("scheduler").SCHEDULED_JOBS)
        assert all(j["next_run_time"] is None and j["last_run"] is None for j in data["jobs"])


# ============================================================================
# GET /admin/ai-providers
# ============================================================================

class TestAdminAiProviderStatus:
    def test_returns_provider_manager_stats_without_making_real_calls(
        self, client, make_user, auth_headers
    ):
        """
        Under TestingConfig, warm_model_discovery() is never called (see
        test_app_factory_ai_discovery_wiring.py), so this must return
        provider_manager's existing static stats without attempting any
        live network call.
        """
        admin = make_user(role="admin", status="approved")

        resp = client.get("/admin/ai-providers", headers=auth_headers(admin))

        assert resp.status_code == 200
        body = resp.get_json()
        assert body["status"] == "success"
        assert "data" in body


# ============================================================================
# POST /admin/reconciliation/run
# ============================================================================

class TestAdminTriggerReconciliation:
    def test_runs_against_empty_db_with_zero_drift(self, client, make_user, auth_headers, csrf_headers, fakeredis_client):
        admin = make_user(role="admin", status="approved")

        resp = client.post("/admin/reconciliation/run", headers={**auth_headers(admin), **csrf_headers(client)})

        assert resp.status_code == 200
        body = resp.get_json()
        assert body["status"] == "success"
        data = body["data"]
        assert data["corrected_count"] == 0
        assert data["drifts_found"] == 0
        assert "checked_at" in data

    def test_detects_and_corrects_a_real_counter_drift(
        self, client, db_session, make_user, make_post, make_comment, auth_headers, csrf_headers,
        fakeredis_client,
    ):
        """
        Seed a genuine denormalized-counter drift (Post.comments_count
        out of sync with the actual comment row count) and confirm the
        admin-triggered run finds and corrects it, exercising the real
        reconciliation logic end-to-end through the route rather than
        just confirming the endpoint returns 200 against an empty DB.
        """
        admin = make_user(role="admin", status="approved")
        author = make_user(role="student", status="approved")
        post = make_post(author, title="Drift post", comments_count=5)
        make_comment(post, author)  # only 1 real comment, counter says 5

        resp = client.post("/admin/reconciliation/run", headers={**auth_headers(admin), **csrf_headers(client)})

        assert resp.status_code == 200
        data = resp.get_json()["data"]
        assert data["counters_checked"] >= 1
        assert data["drifts_found"] >= 1
        assert data["corrected_count"] >= 1

        from models import Post
        refreshed = Post.query.get(post.id)
        assert refreshed.comments_count == 1


# ============================================================================
# Role matrix: who may open the page, which cards it shows, which endpoints
# each role may call. One table so the gates cannot drift apart again (the
# page used to be admin/system while the moderation API was admin/moderator).
# ============================================================================

class TestRoleMatrix:
    OPS = ("/admin/health", "/admin/scheduler", "/admin/ai-providers")
    MODERATION = ("/admin/moderation/reports",)

    @pytest.mark.parametrize("role,page,ops,moderation", [
        ("admin", 200, 200, 200),
        ("system", 200, 200, 403),
        ("moderator", 200, 403, 200),
        ("student", 403, 403, 403),
    ])
    def test_role_matrix(self, client, make_user, auth_headers, role, page, ops, moderation):
        user = make_user(role=role, status="approved")
        headers = auth_headers(user)

        assert client.get("/admin", headers=headers).status_code == page
        for url in self.OPS:
            assert client.get(url, headers=headers).status_code == ops, url
        for url in self.MODERATION:
            assert client.get(url, headers=headers).status_code == moderation, url

    def test_page_only_renders_the_cards_a_role_can_use(self, client, make_user, auth_headers):
        moderator = make_user(role="moderator", status="approved")
        system = make_user(role="system", status="approved")

        mod_html = client.get("/admin", headers=auth_headers(moderator)).get_data(as_text=True)
        sys_html = client.get("/admin", headers=auth_headers(system)).get_data(as_text=True)

        assert 'id="admin-mod-reports"' in mod_html
        assert 'id="admin-health-body"' not in mod_html
        assert 'id="admin-health-body"' in sys_html
        assert 'id="admin-mod-reports"' not in sys_html

    @pytest.mark.parametrize("role,expected", [("admin", 201), ("system", 201), ("moderator", 403)])
    def test_snapshot_uses_the_ops_gate(
        self, client, make_user, auth_headers, csrf_headers, fakeredis_client, role, expected
    ):
        user = make_user(role=role, status="approved")

        resp = client.post(
            "/student/leaderboard/snapshot",
            json={"type": "weekly"},
            headers={**auth_headers(user), **csrf_headers(client)},
        )

        assert resp.status_code == expected


# ============================================================================
# Manual runs share the scheduler's distributed lock
# ============================================================================

class TestManualRunsTakeTheSchedulerLock:
    LOCK = "sh:1:sched:lock:counter_reconciliation"

    def _post(self, client, admin, auth_headers, csrf_headers):
        return client.post("/admin/reconciliation/run",
                           headers={**auth_headers(admin), **csrf_headers(client)})

    def test_reconciliation_is_refused_while_the_scheduled_job_holds_the_lock(
        self, client, make_user, auth_headers, csrf_headers, fakeredis_client, monkeypatch
    ):
        import services.reconciliation_service as svc
        ran = []
        monkeypatch.setattr(svc, "reconcile_denormalized_counts", lambda: ran.append(1))
        fakeredis_client.set(self.LOCK, "scheduler-on-another-instance", nx=True, ex=600)
        admin = make_user(role="admin", status="approved")

        resp = self._post(client, admin, auth_headers, csrf_headers)

        assert resp.status_code == 409
        assert ran == []

    def test_reconciliation_fails_closed_when_redis_is_unavailable(
        self, client, make_user, auth_headers, csrf_headers, raising_redis_client
    ):
        admin = make_user(role="admin", status="approved")

        assert self._post(client, admin, auth_headers, csrf_headers).status_code == 409

    def test_the_lock_is_released_after_a_run(
        self, client, make_user, auth_headers, csrf_headers, fakeredis_client
    ):
        admin = make_user(role="admin", status="approved")

        assert self._post(client, admin, auth_headers, csrf_headers).status_code == 200
        assert fakeredis_client.get(self.LOCK) is None
        assert self._post(client, admin, auth_headers, csrf_headers).status_code == 200

    def test_run_is_written_to_the_audit_log(
        self, app, client, make_user, auth_headers, csrf_headers, fakeredis_client
    ):
        from tests.integration.test_admin_moderation import _capture_app_log
        admin = make_user(role="admin", status="approved")

        lines = _capture_app_log(app, lambda: self._post(client, admin, auth_headers, csrf_headers))

        assert any(f"admin_audit event=reconciliation_run actor_id={admin.id}" in l for l in lines)


class TestSnapshotEndpoint:
    def _post(self, client, user, auth_headers, csrf_headers, kind="weekly"):
        return client.post("/student/leaderboard/snapshot", json={"type": kind},
                           headers={**auth_headers(user), **csrf_headers(client)})

    def test_first_snapshot_is_created_and_a_repeat_says_nothing_was_created(
        self, client, make_user, auth_headers, csrf_headers, fakeredis_client
    ):
        admin = make_user(role="admin", status="approved")
        make_user(role="student", status="approved", reputation=10)

        first = self._post(client, admin, auth_headers, csrf_headers)
        again = self._post(client, admin, auth_headers, csrf_headers)

        assert first.status_code == 201
        assert first.get_json()["data"]["snapshot_created"] is True
        assert again.status_code == 200
        assert again.get_json()["data"]["snapshot_created"] is False
        assert "already taken" in again.get_json()["message"]

    def test_snapshot_is_refused_while_the_scheduled_job_holds_the_lock(
        self, client, make_user, auth_headers, csrf_headers, fakeredis_client
    ):
        from models import LeaderboardSnapshot
        fakeredis_client.set("sh:1:sched:lock:weekly_leaderboard_snapshot", "other", nx=True, ex=600)
        admin = make_user(role="admin", status="approved")
        make_user(role="student", status="approved", reputation=10)

        resp = self._post(client, admin, auth_headers, csrf_headers)

        assert resp.status_code == 409
        assert LeaderboardSnapshot.query.count() == 0

    def test_snapshot_is_written_to_the_audit_log(
        self, app, client, make_user, auth_headers, csrf_headers, fakeredis_client
    ):
        from tests.integration.test_admin_moderation import _capture_app_log
        admin = make_user(role="admin", status="approved")

        lines = _capture_app_log(app, lambda: self._post(client, admin, auth_headers, csrf_headers))

        assert any(f"admin_audit event=leaderboard_snapshot actor_id={admin.id}" in l for l in lines)


class TestSchedulerLastRunIsSharedState:
    """The card used to describe the answering instance's own APScheduler, so
    it flipped between refreshes behind a load balancer and could not say when
    anything last ran. Outcomes are now written to Redis by whichever instance
    ran the job, and read back by any instance."""

    def test_a_job_run_is_recorded_and_visible_from_the_admin_endpoint(
        self, client, make_user, auth_headers, fakeredis_client
    ):
        import scheduler

        scheduler._run_locked("counter_reconciliation", lambda: None)
        admin = make_user(role="admin", status="approved")

        jobs = client.get("/admin/scheduler", headers=auth_headers(admin)).get_json()["data"]["jobs"]

        job = next(j for j in jobs if j["id"] == "counter_reconciliation")
        assert job["last_run"]["status"] == "ok"
        assert job["last_run"]["finished_at"]
        assert job["last_run"]["instance"]

    def test_a_failing_job_is_recorded_as_an_error_and_still_raises(
        self, client, make_user, auth_headers, fakeredis_client
    ):
        import scheduler

        def boom():
            raise RuntimeError("db gone")

        with pytest.raises(RuntimeError):
            scheduler._run_locked("auth_cleanup", boom)

        record = scheduler.last_job_run("auth_cleanup")
        assert record["status"] == "error" and record["error"] == "RuntimeError"

    def test_a_skipped_tick_does_not_overwrite_the_last_run(self, fakeredis_client):
        import scheduler

        scheduler._run_locked("auth_cleanup", lambda: None)
        fakeredis_client.set("sh:1:sched:lock:auth_cleanup", "other-instance", nx=True, ex=600)
        scheduler._run_locked("auth_cleanup", lambda: (_ for _ in ()).throw(AssertionError("must not run")))

        assert scheduler.last_job_run("auth_cleanup")["status"] == "ok"

    def test_every_registered_job_is_listed(self):
        """SCHEDULED_JOBS must stay in step with init_scheduler's add_job calls."""
        import re
        from pathlib import Path
        import scheduler

        source = (Path(scheduler.__file__)).read_text()
        registered = set(re.findall(r'id="([a-z_]+)",\s*\n\s*name="', source))

        assert registered == set(scheduler.SCHEDULED_JOBS)


# ============================================================================
# Health: no internals in responses, "not configured" vs "unreachable"
# ============================================================================

class TestHealthDoesNotLeakInternals:
    def test_redis_not_configured_is_reported_as_such(
        self, client, make_user, auth_headers, monkeypatch
    ):
        import extensions
        monkeypatch.setattr(extensions, "redis_client", None)
        admin = make_user(role="admin", status="approved")

        redis = client.get("/admin/health", headers=auth_headers(admin)).get_json()["data"]["redis"]

        assert redis == {"connected": False, "configured": False, "error": "not configured"}

    def test_redis_down_does_not_echo_the_driver_error(
        self, client, make_user, auth_headers, raising_redis_client
    ):
        admin = make_user(role="admin", status="approved")

        resp = client.get("/admin/health", headers=auth_headers(admin))

        redis = resp.get_json()["data"]["redis"]
        assert redis == {"connected": False, "configured": True, "error": "unreachable"}
        assert "simulated failure" not in resp.get_data(as_text=True)

    def test_database_failure_is_a_short_status_and_the_session_recovers(
        self, client, db_session, make_user, auth_headers, monkeypatch
    ):
        from extensions import db
        admin = make_user(role="admin", status="approved")
        headers = auth_headers(admin)
        real_execute = db.session.execute
        state = {"fail": True}

        def flaky(*args, **kwargs):
            if state["fail"]:
                state["fail"] = False
                raise RuntimeError("could not connect to server at host db.internal:5432")
            return real_execute(*args, **kwargs)

        monkeypatch.setattr(db.session, "execute", flaky)

        resp = client.get("/admin/health", headers=headers)

        assert resp.get_json()["data"]["database"] == {"connected": False, "error": "unreachable"}
        assert "db.internal" not in resp.get_data(as_text=True)


class TestPublicHealth:
    def test_reports_status_database_and_scheduler_only(self, client):
        resp = client.get("/health")

        assert resp.status_code == 200
        assert resp.get_json() == {
            "status": "healthy",
            "database": "connected",
            "scheduler": {"running": False},
        }

    def test_does_not_expose_configuration(self, client):
        body = client.get("/health").get_data(as_text=True)

        assert "mail_server" not in body
        assert "email_configured" not in body
        assert "next_run_time" not in body


# ============================================================================
# The /admin page for a browser
# ============================================================================

class TestAdminPageNavigation:
    BROWSER = {"Accept": "text/html,application/xhtml+xml"}

    def test_signed_out_browser_is_redirected_to_login(self, client):
        resp = client.get("/admin", headers=self.BROWSER)

        assert resp.status_code == 302
        assert resp.headers["Location"].endswith("/student/login")

    def test_signed_out_api_call_still_gets_json(self, client):
        resp = client.get("/admin")

        assert resp.status_code == 401
        assert resp.is_json

    def test_signed_in_student_gets_403_not_a_redirect(self, client, make_user, auth_headers):
        student = make_user(role="student", status="approved")

        resp = client.get("/admin", headers={**auth_headers(student), **self.BROWSER})

        assert resp.status_code == 403

    def test_trailing_slash_serves_the_page(self, client, make_user, auth_headers):
        admin = make_user(role="admin", status="approved")

        assert client.get("/admin/", headers=auth_headers(admin)).status_code == 200
