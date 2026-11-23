"""
Opt-in fixture that makes SQLite honour SAVEPOINT / ROLLBACK like PostgreSQL.

pysqlite's default transaction handling emits BEGIN lazily (only before
INSERT/UPDATE/DELETE), so a SAVEPOINT issued first runs in autocommit mode
and RELEASE then COMMITS whatever was inside it -- a later ROLLBACK cannot
undo it. Code that relies on savepoints (begin_nested() idempotent inserts)
and tests that assert "nothing persisted after a rollback" need the real
semantics. This is the workaround from the SQLAlchemy documentation
("Serializable isolation / Savepoints / Transactional DDL" for pysqlite).

It is opt-in (``pytest.mark.usefixtures("real_savepoints")``) rather than
global because the explicit BEGIN makes ``PRAGMA foreign_keys=ON`` a no-op
inside the session's transaction, which other tests rely on.
"""

import sqlite3

import pytest
from sqlalchemy import event

from extensions import db


@pytest.fixture
def real_savepoints(app):
    engine = db.engine
    if engine.dialect.name != "sqlite":      # TEST_DATABASE_URL may point at PostgreSQL
        yield
        return

    raw = engine.raw_connection()
    dbapi_connection = raw.driver_connection
    previous_isolation = dbapi_connection.isolation_level
    dbapi_connection.isolation_level = None

    def _explicit_begin(conn):
        # The suite's StaticPool shares ONE DBAPI connection between
        # sessions (e.g. a streaming response's own session), so only open
        # a transaction if none is already open.
        if not conn.connection.dbapi_connection.in_transaction:
            conn.exec_driver_sql("BEGIN")

    event.listen(engine, "begin", _explicit_begin)

    # A Connection can believe a transaction is open after a different
    # session already committed it on the shared connection; a ROLLBACK with
    # nothing to roll back is then harmless, not an error.
    original_do_rollback = engine.dialect.do_rollback

    def _tolerant_do_rollback(dbapi_conn):
        try:
            original_do_rollback(dbapi_conn)
        except sqlite3.OperationalError as exc:
            if "no transaction is active" not in str(exc):
                raise

    engine.dialect.do_rollback = _tolerant_do_rollback
    try:
        yield
    finally:
        engine.dialect.do_rollback = original_do_rollback
        event.remove(engine, "begin", _explicit_begin)
        dbapi_connection.isolation_level = previous_isolation
        raw.close()
