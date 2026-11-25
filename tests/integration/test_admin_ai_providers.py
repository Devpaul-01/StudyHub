"""
The AI Providers card renders what /admin/ai-providers returns. The gateway
migration reshaped provider_manager.get_stats() (no `providers` list any
more) while the card kept reading the old fields and rendered
"undefined / undefined". These tests pin both sides of that contract.
"""

import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

ADMIN_JS = Path(__file__).resolve().parents[2] / "static" / "js" / "admin" / "admin.init.js"

# Keys every configured response must carry for the card to render.
CONFIGURED_KEYS = {
    "configured", "base_url", "project_id", "text_model", "vision_model",
    "supports_vision", "text_model_fallback_count", "vision_model_fallback_count",
    "cooling_down", "cooldown_period_seconds", "state_source",
}


@pytest.fixture
def configured_gateway(monkeypatch):
    from services.ai_provider_service import provider_manager

    monkeypatch.setattr(provider_manager, "providers", [{
        "name": "gateway",
        "base_url": "https://gateway.example",
        "project_id": "proj_1",
        "text_model": "text-a",
        "vision_model": "vision-a",
        "supports_vision": True,
        "text_model_fallbacks": ["text-b"],
        "vision_model_fallbacks": [],
    }])


def test_unconfigured_gateway_response_shape(client, make_user, auth_headers, monkeypatch):
    from services.ai_provider_service import provider_manager

    monkeypatch.setattr(provider_manager, "providers", [])
    admin = make_user(role="admin", status="approved")

    data = client.get("/admin/ai-providers", headers=auth_headers(admin)).get_json()["data"]

    assert data["configured"] is False
    assert data["state_source"] in ("redis", "in-memory")


def test_configured_gateway_response_has_every_key_the_card_reads(
    client, make_user, auth_headers, configured_gateway
):
    admin = make_user(role="admin", status="approved")

    data = client.get("/admin/ai-providers", headers=auth_headers(admin)).get_json()["data"]

    assert CONFIGURED_KEYS <= set(data)
    assert data["text_model_fallback_count"] == 1


def test_card_reads_only_keys_the_backend_returns():
    source = ADMIN_JS.read_text()
    body = source[source.index("async function loadProviders"):source.index("// ── Reconciliation")]
    used = set(re.findall(r"\bd\.([a-z_]+)", body))
    assert used <= CONFIGURED_KEYS, f"card reads fields the API does not return: {used - CONFIGURED_KEYS}"
