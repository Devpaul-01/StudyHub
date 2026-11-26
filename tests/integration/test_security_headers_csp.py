def test_csp_enforces_safe_directives_and_reports_script_policy(client):
    resp = client.get("/health") if client.get("/health").status_code != 404 else client.get("/")
    csp = resp.headers["Content-Security-Policy"]
    assert "object-src 'none'" in csp and "frame-ancestors 'none'" in csp
    assert "script-src" not in csp                      # not enforced yet
    report_only = resp.headers["Content-Security-Policy-Report-Only"]
    assert "script-src 'self'" in report_only and "'unsafe-inline'" not in report_only
