"""drop columns and a table that nothing reads or writes

Confirmed unused by tracing references in routes, services, JS, templates and
tests (and, for the columns, in the weekly reconciliation job):

  posts.dislikes_count           never written; only echoed as a constant 0
  posts.helpful_reactions_count  never read or written (removed from the
                                 reconciliation list earlier)
  bookmarks.last_accessed_at     never read or written
  post_events (whole table)      no model usage anywhere

Data loss note: the columns only ever held their default value (0/NULL) and
post_events has no writer, so no application data is dropped. If the
post_events table in your database contains rows, export them before running
this migration (the downgrade recreates the empty table and columns).

Revision ID: a9f6c2d8e3b7
Revises: e6d4a0c3b7f5
"""
from alembic import op
import sqlalchemy as sa

revision = "a9f6c2d8e3b7"
down_revision = "e6d4a0c3b7f5"
branch_labels = None
depends_on = None

COLUMNS = [
    ("posts", "dislikes_count", sa.Integer(), "0"),
    ("posts", "helpful_reactions_count", sa.Integer(), "0"),
    ("bookmarks", "last_accessed_at", sa.DateTime(), None),
]


def _columns(conn, table):
    return {c["name"] for c in sa.inspect(conn).get_columns(table)}


def upgrade():
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if "post_events" in insp.get_table_names():
        op.drop_table("post_events")
    for table, column, _, _ in COLUMNS:
        if column in _columns(conn, table):
            with op.batch_alter_table(table) as batch:
                batch.drop_column(column)


def downgrade():
    conn = op.get_bind()
    for table, column, type_, default in COLUMNS:
        if column not in _columns(conn, table):
            with op.batch_alter_table(table) as batch:
                batch.add_column(sa.Column(column, type_, server_default=default))
    if "post_events" not in sa.inspect(conn).get_table_names():
        op.create_table(
            "post_events",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("post_id", sa.Integer(), sa.ForeignKey("posts.id", ondelete="CASCADE"), nullable=False),
            sa.Column("event_type", sa.String(50), nullable=False),
            sa.Column("event_data", sa.JSON()),
            sa.Column("triggered_at", sa.DateTime()),
            sa.Column("processed", sa.Boolean()),
            sa.Column("awarded_badge_id", sa.Integer(), sa.ForeignKey("badges.id")),
            sa.UniqueConstraint("post_id", "event_type", name="unique_post_event"),
        )
        op.create_index("ix_post_events_post_id", "post_events", ["post_id"])
        op.create_index("ix_post_events_event_type", "post_events", ["event_type"])
        op.create_index("ix_post_events_processed", "post_events", ["processed"])
