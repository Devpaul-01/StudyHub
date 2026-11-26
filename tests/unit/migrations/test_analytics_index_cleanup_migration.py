"""AN-21: duplicate/prefix indexes are dropped and the composite post_views index added."""
import importlib.util
import pathlib

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

MIGRATION = pathlib.Path(__file__).parents[3] / "migrations/versions/e8c4f1a6b3d7_analytics_index_cleanup.py"


def _run(engine, fn="upgrade"):
    spec = importlib.util.spec_from_file_location("analytics_index_cleanup", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with engine.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            getattr(module, fn)()


def _indexes(engine, table):
    return {i["name"] for i in sa.inspect(engine).get_indexes(table)}


@pytest.fixture
def old_schema():
    engine = sa.create_engine("sqlite://")
    with engine.begin() as c:
        c.execute(sa.text("CREATE TABLE user_activity (id INTEGER PRIMARY KEY, user_id INT, activity_date DATE, "
                          "UNIQUE (user_id, activity_date))"))
        c.execute(sa.text("CREATE INDEX ix_user_activity_user_id ON user_activity (user_id)"))
        c.execute(sa.text("CREATE INDEX idx_user_activity_user_date_score ON user_activity (user_id, activity_date)"))
        c.execute(sa.text("CREATE TABLE post_views (id INTEGER PRIMARY KEY, user_id INT, post_id INT, viewed_at DATETIME)"))
        c.execute(sa.text("CREATE INDEX ix_post_views_post_id ON post_views (post_id)"))
        c.execute(sa.text("CREATE INDEX ix_post_views_viewed_at ON post_views (viewed_at)"))
    return engine


def test_upgrade_drops_redundant_and_adds_composite(old_schema):
    _run(old_schema)
    assert _indexes(old_schema, "user_activity") == set()
    assert _indexes(old_schema, "post_views") == {"ix_post_views_viewed_at", "ix_post_views_post_id_viewed_at"}


def test_upgrade_is_idempotent_and_tolerates_missing_tables(old_schema):
    _run(old_schema)
    _run(old_schema)
    _run(sa.create_engine("sqlite://"))  # no tables at all


def test_downgrade_restores_previous_indexes(old_schema):
    _run(old_schema)
    _run(old_schema, "downgrade")
    assert _indexes(old_schema, "user_activity") == {"ix_user_activity_user_id", "idx_user_activity_user_date_score"}
    assert "ix_post_views_post_id" in _indexes(old_schema, "post_views")
