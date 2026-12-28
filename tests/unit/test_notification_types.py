"""
The notification type registry must match what is produced and what the UI shows
(audit NOTIF-11).
"""
import re
from pathlib import Path

from services import notification_types as nt

ROOT = Path(__file__).resolve().parents[2]


def _produced_types():
    """Every notification_type="..." literal in code that creates notifications."""
    found = set()
    for folder in ("routes", "services"):
        for path in (ROOT / folder).rglob("*.py"):
            if path.name == "notification_types.py":
                continue
            found.update(re.findall(r'notification_type\s*=\s*["\']([a-z_]+)["\']', path.read_text(encoding="utf-8")))
    return found


def test_every_produced_type_is_registered():
    unregistered = _produced_types() - nt.KNOWN_TYPES
    assert not unregistered, f"types produced but missing from the registry: {sorted(unregistered)}"


def test_no_registered_type_is_dead():
    """A chip can't promise notifications nothing creates (the old 'messages'/'helpful')."""
    dead = nt.KNOWN_TYPES - _produced_types()
    assert not dead, f"registered types that no producer emits: {sorted(dead)}"


def test_a_type_appears_under_one_chip_only():
    seen = {}
    for value, _label, types in nt.GROUPS:
        for t in types or ():
            assert t not in seen, f"{t} is under both {seen[t]!r} and {value!r}"
            seen[t] = value


def test_frontend_chip_list_matches_the_registry():
    ts = (ROOT / "frontend/src/features/notifications/types.ts").read_text(encoding="utf-8")
    block = ts[ts.index("export const FILTERS"):ts.index("export type FilterValue")]
    chips = re.findall(r"value:\s*'([^']*)',\s*label:\s*'([^']*)'", block)
    assert chips == [(value, label) for value, label, _types in nt.GROUPS]
