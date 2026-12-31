"""`flask init-db` is the only supported way to build a new, empty database."""
from extensions import db


def test_refuses_a_database_that_already_has_tables(app, db_session):
    result = app.test_cli_runner().invoke(args=["init-db"])
    assert result.exit_code != 0
    assert "flask db upgrade" in result.output


def test_builds_stamps_and_seeds_an_empty_database(app, db_session):
    from sqlalchemy import inspect, text

    db.session.remove()
    db.drop_all()
    db.session.execute(text("DROP TABLE IF EXISTS alembic_version"))
    db.session.commit()
    try:
        result = app.test_cli_runner().invoke(args=["init-db"])
        assert result.exit_code == 0, result.output
        tables = set(inspect(db.engine).get_table_names())
        assert {"users", "posts", "push_tokens", "alembic_version"} <= tables
        assert db.session.execute(text("SELECT version_num FROM alembic_version")).scalar()
        assert db.session.execute(text("SELECT count(*) FROM badges")).scalar() > 0
    finally:
        # Leave the session-wide schema in place for the tests that follow.
        db.session.remove()
        db.create_all()
