"""
The notifications migration (a8f3c1d5e702) upgrades an old-shaped table, is a
no-op on a database built from the current models, is safe to run twice, and
can be reversed (audit NOTIF-13/14/22).
"""
import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

MIGRATION = Path(__file__).resolve().parents[2] / "migrations/versions/a8f3c1d5e702_notification_actor_and_indexes.py"
INDEX = "ix_notifications_user_read_created"


def _load():
    spec = importlib.util.spec_from_file_location("notif_migration", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, fn):
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            fn()


def _old_schema(engine):
    """notifications as create_all() built it before the audit."""
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE users (id INTEGER PRIMARY KEY)"))
        conn.execute(sa.text("""
            CREATE TABLE notifications (
                id INTEGER PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title VARCHAR(200) NOT NULL, body TEXT NOT NULL, link VARCHAR(200),
                notification_type VARCHAR(50), related_type VARCHAR(20), related_id INTEGER,
                is_read BOOLEAN, created_at DATETIME, read_at DATETIME)"""))
        conn.execute(sa.text("CREATE INDEX ix_notifications_user_id ON notifications (user_id)"))
        conn.execute(sa.text("INSERT INTO users (id) VALUES (1)"))
        conn.execute(sa.text("INSERT INTO notifications (user_id, title, body, notification_type) VALUES (1,'a','b',NULL)"))
        conn.execute(sa.text("INSERT INTO notifications (user_id, title, body, notification_type) VALUES (1,'a','b','like')"))


def _state(engine):
    insp = sa.inspect(engine)
    columns = {c["name"]: c for c in insp.get_columns("notifications")}
    return columns, {i["name"] for i in insp.get_indexes("notifications")}


@pytest.fixture
def migration():
    return _load()


def test_upgrades_an_old_table_and_keeps_data(migration):
    engine = sa.create_engine("sqlite://")
    _old_schema(engine)

    _run(engine, migration.upgrade)

    columns, indexes = _state(engine)
    assert "actor_id" in columns and columns["actor_id"]["nullable"]
    assert columns["notification_type"]["nullable"] is False
    assert INDEX in indexes
    with engine.connect() as conn:
        types = sorted(r[0] for r in conn.execute(sa.text("SELECT notification_type FROM notifications")))
    assert types == ["like", "unknown"], "NULL types are backfilled, existing rows kept"


def test_running_twice_is_safe(migration):
    engine = sa.create_engine("sqlite://")
    _old_schema(engine)
    _run(engine, migration.upgrade)
    _run(engine, migration.upgrade)
    assert INDEX in _state(engine)[1]


def test_noop_on_a_database_created_from_the_models(migration, app):
    from extensions import db

    engine = sa.create_engine("sqlite://")
    with engine.begin() as conn:
        db.metadata.create_all(conn, tables=[db.metadata.tables["users"], db.metadata.tables["notifications"]])
    before = _state(engine)

    _run(engine, migration.upgrade)

    assert _state(engine)[1] == before[1]
    assert INDEX in before[1], "the model itself declares the composite index"
    assert before[0]["notification_type"]["nullable"] is False


def test_skips_when_the_table_does_not_exist(migration):
    engine = sa.create_engine("sqlite://")
    _run(engine, migration.upgrade)  # must not raise
    _run(engine, migration.downgrade)


def test_downgrade_reverses_it(migration):
    engine = sa.create_engine("sqlite://")
    _old_schema(engine)
    _run(engine, migration.upgrade)
    _run(engine, migration.downgrade)
    columns, indexes = _state(engine)
    assert "actor_id" not in columns
    assert columns["notification_type"]["nullable"] is True
    assert INDEX not in indexes


def test_the_migration_history_has_a_single_head():
    """Two heads make `flask db upgrade` refuse to run. This migration must extend the
    current head, not a stale one (it was re-parented after main gained new revisions)."""
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    config = Config()
    config.set_main_option("script_location", str(MIGRATION.parents[1]))
    assert len(ScriptDirectory.from_config(config).get_heads()) == 1
