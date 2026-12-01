"""
The Learnora archived_at / index migration is safe on every kind of database
(LRN-22): one that already has the column and indexes, one that has neither,
and a fresh one with no table at all.
"""

import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

pytestmark = pytest.mark.integration

PATH = next(pathlib.Path(__file__).resolve().parents[2].glob("migrations/versions/d8e5f2a1b7c4_*.py"))


def _migration():
    spec = importlib.util.spec_from_file_location("learnora_migration", PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(engine, fn):
    module = _migration()
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, fn)()


@pytest.fixture
def engine():
    return sa.create_engine("sqlite://")


def _legacy_table(engine, with_indexes=False):
    with engine.begin() as conn:
        conn.execute(sa.text(
            "CREATE TABLE ai_conversations (id INTEGER PRIMARY KEY, user_id INTEGER, "
            "is_archived BOOLEAN, last_message_at DATETIME)"
        ))
        conn.execute(sa.text("INSERT INTO ai_conversations (id, user_id, is_archived) VALUES (1, 1, 1), (2, 1, 0)"))
        if with_indexes:
            conn.execute(sa.text("CREATE INDEX idx_ai_conv_archived_last_msg ON ai_conversations (is_archived, last_message_at)"))


def _state(engine):
    insp = sa.inspect(engine)
    return (
        {c["name"] for c in insp.get_columns("ai_conversations")},
        {i["name"] for i in insp.get_indexes("ai_conversations")},
    )


def test_legacy_table_gets_the_column_both_indexes_and_a_backfill(engine):
    _legacy_table(engine)

    _run(engine, "upgrade")

    columns, indexes = _state(engine)
    assert "archived_at" in columns
    assert {"idx_ai_conv_user_archived_lastmsg", "idx_ai_conv_archived_last_msg"} <= indexes
    with engine.connect() as conn:
        rows = dict(conn.execute(sa.text("SELECT id, archived_at IS NOT NULL FROM ai_conversations")).all())
    assert rows == {1: 1, 2: 0}  # only the archived row is stamped


def test_it_is_a_no_op_when_everything_already_exists(engine):
    _legacy_table(engine, with_indexes=True)
    _run(engine, "upgrade")

    _run(engine, "upgrade")  # must not raise "duplicate column" / "index exists"

    columns, indexes = _state(engine)
    assert "archived_at" in columns and "idx_ai_conv_archived_last_msg" in indexes


def test_a_database_without_the_table_is_left_alone(engine):
    _run(engine, "upgrade")

    assert "ai_conversations" not in sa.inspect(engine).get_table_names()


def test_downgrade_drops_only_the_column(engine):
    _legacy_table(engine)
    _run(engine, "upgrade")

    _run(engine, "downgrade")

    columns, indexes = _state(engine)
    assert "archived_at" not in columns
    assert "idx_ai_conv_archived_last_msg" in indexes
