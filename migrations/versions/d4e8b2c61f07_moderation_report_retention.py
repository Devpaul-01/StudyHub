"""moderation: reports outlive their content, one pending report per reporter

Revision ID: d4e8b2c61f07
Revises: c4d9a7e21f58
Create Date: 2026-11-26 00:00:00.000000

Admin audit findings ADM-04, ADM-06 and ADM-20.

* post_reports / message_reports / user_warnings had foreign keys without an
  ON DELETE rule, so a single report made the reported post undeletable by
  its author (the DELETE failed on the foreign key). Content and account
  references now use ON DELETE SET NULL (user_warnings.user_id CASCADE: a
  warning about a deleted account has no subject left). post_id, message_id
  and reported_by become nullable to allow that.
* content_snapshot (JSON) keeps what was reported so a report stays
  reviewable after its content is gone. Existing reports are backfilled
  from the content that still exists.
* (status, reported_at) indexes for the moderation queue's filter + sort.
* A partial unique index allows one pending report per reporter per
  content item. Existing duplicate pending reports are closed first
  (the earliest is kept), otherwise the index could not be created.

The tables were originally created by db.create_all() (message_reports by
migration f75e60334a86), so every step looks at the live schema first and
skips what is already in place. The foreign key rewrite is PostgreSQL-only;
SQLite (dev/test) gets its schema from create_all() and does not enforce
the rules this migration changes.

Downgrade removes the indexes and content_snapshot. It deliberately does
not restore the old foreign keys / NOT NULL: rows detached since the
upgrade have NULLs there, so restoring them could fail.
"""
from alembic import op
import sqlalchemy as sa


revision = "d4e8b2c61f07"
down_revision = "c4d9a7e21f58"
branch_labels = None
depends_on = None


# (table, column, referenced table, ondelete rule, make nullable?)
_FK_RULES = [
    ("post_reports", "post_id", "posts", "SET NULL", True),
    ("post_reports", "reported_by", "users", "SET NULL", True),
    ("post_reports", "reviewed_by", "users", "SET NULL", False),
    ("message_reports", "message_id", "messages", "SET NULL", True),
    ("message_reports", "reported_by", "users", "SET NULL", True),
    ("message_reports", "reviewed_by", "users", "SET NULL", False),
    ("user_warnings", "user_id", "users", "CASCADE", False),
    ("user_warnings", "issued_by", "users", "SET NULL", False),
]

# (report table, content id column, snapshot builder source)
_REPORT_TABLES = [
    ("post_reports", "post_id"),
    ("message_reports", "message_id"),
]


def _inspector():
    return sa.inspect(op.get_bind())


def _has_table(name):
    return _inspector().has_table(name)


def _has_column(table, column):
    return any(c["name"] == column for c in _inspector().get_columns(table))


def _has_index(table, name):
    return any(i["name"] == name for i in _inspector().get_indexes(table))


def _snapshot_for(bind, table, content_id):
    """Snapshot of the content a report points at, or None if it is gone."""
    if content_id is None:
        return None
    if table == "post_reports":
        row = bind.execute(
            sa.text("SELECT title, text_content, student_id FROM posts WHERE id = :i"),
            {"i": content_id},
        ).fetchone()
        if row is None:
            return None
        return {"title": row[0], "excerpt": (row[1] or "")[:500], "author_id": row[2]}
    row = bind.execute(
        sa.text("SELECT body, sender_id FROM messages WHERE id = :i"),
        {"i": content_id},
    ).fetchone()
    if row is None:
        return None
    return {"body": (row[0] or "")[:500], "sender_id": row[1]}


def _backfill_snapshots(table, content_col):
    bind = op.get_bind()
    tbl = sa.table(table, sa.column("id", sa.Integer), sa.column("content_snapshot", sa.JSON))
    rows = bind.execute(
        sa.text(f"SELECT id, {content_col} FROM {table} WHERE content_snapshot IS NULL")
    ).fetchall()
    for report_id, content_id in rows:
        snapshot = _snapshot_for(bind, table, content_id)
        if snapshot is not None:
            bind.execute(
                tbl.update().where(tbl.c.id == report_id).values(content_snapshot=snapshot)
            )


def _close_duplicate_pending(table, content_col):
    """Keep the earliest pending report per (content, reporter); close the rest."""
    bind = op.get_bind()
    rows = bind.execute(sa.text(
        f"SELECT id, {content_col}, reported_by FROM {table} "
        f"WHERE status = 'pending' AND {content_col} IS NOT NULL AND reported_by IS NOT NULL "
        f"ORDER BY id"
    )).fetchall()
    seen, duplicates = set(), []
    for report_id, content_id, reporter_id in rows:
        key = (content_id, reporter_id)
        if key in seen:
            duplicates.append(report_id)
        else:
            seen.add(key)
    for report_id in duplicates:
        bind.execute(
            sa.text(
                f"UPDATE {table} SET status = 'reviewed', action_taken = 'duplicate', "
                f"review_notes = 'Closed by migration d4e8b2c61f07: duplicate pending report' "
                f"WHERE id = :i"
            ),
            {"i": report_id},
        )


def _rewrite_foreign_key(table, column, ref_table, ondelete, make_nullable):
    inspector = _inspector()
    for fk in inspector.get_foreign_keys(table):
        if fk["constrained_columns"] == [column]:
            if (fk.get("options") or {}).get("ondelete", "").upper() == ondelete:
                break  # already the desired rule
            op.drop_constraint(fk["name"], table, type_="foreignkey")
            op.create_foreign_key(
                fk["name"], table, ref_table, [column], ["id"], ondelete=ondelete
            )
            break
    if make_nullable:
        op.alter_column(table, column, existing_type=sa.Integer(), nullable=True)


def upgrade():
    bind = op.get_bind()

    for table, content_col in _REPORT_TABLES:
        if not _has_table(table):
            continue  # created later by db.create_all() with the new shape
        if not _has_column(table, "content_snapshot"):
            op.add_column(table, sa.Column("content_snapshot", sa.JSON(), nullable=True))
        _backfill_snapshots(table, content_col)
        _close_duplicate_pending(table, content_col)

    if bind.dialect.name == "postgresql":
        for table, column, ref_table, ondelete, make_nullable in _FK_RULES:
            if _has_table(table) and _has_table(ref_table):
                _rewrite_foreign_key(table, column, ref_table, ondelete, make_nullable)

    for table, content_col in _REPORT_TABLES:
        if not _has_table(table):
            continue
        queue_index = f"ix_{table}_status_reported_at"
        if not _has_index(table, queue_index):
            op.create_index(queue_index, table, ["status", "reported_at"])
        unique_index = f"uq_{table}_pending_per_reporter"
        if not _has_index(table, unique_index):
            op.create_index(
                unique_index, table, [content_col, "reported_by"], unique=True,
                postgresql_where=sa.text("status = 'pending'"),
                sqlite_where=sa.text("status = 'pending'"),
            )


def downgrade():
    for table, _content_col in _REPORT_TABLES:
        if not _has_table(table):
            continue
        for name in (f"uq_{table}_pending_per_reporter", f"ix_{table}_status_reported_at"):
            if _has_index(table, name):
                op.drop_index(name, table_name=table)
        if _has_column(table, "content_snapshot"):
            with op.batch_alter_table(table) as batch_op:
                batch_op.drop_column("content_snapshot")
