"""indexes for the direct-message hot paths

* ix_messages_pair_id (sender_id, receiver_id, id): conversation history and
  keyset pagination (both directions of the participant pair).
* ix_messages_receiver_unread (receiver_id, sender_id) WHERE is_read = false:
  unread counts and the per-partner unread totals of the conversation list.
* ix_messages_receiver_sent (receiver_id, sent_at, id): sync_state.

The messages table previously had only single-column indexes. Chosen from
the query shapes in routes/student/messages.py and
services/websocket_messages.py; confirm with EXPLAIN (ANALYZE) on
production-sized data. Plain CREATE INDEX takes a write lock on a large
table - run in a quiet window or create the indexes CONCURRENTLY by hand
first (this migration skips indexes that already exist).

Revision ID: a2f6d8c13e57
Revises: f1c4a7d92b60
"""
from alembic import op
import sqlalchemy as sa

revision = "a2f6d8c13e57"
down_revision = "f1c4a7d92b60"
branch_labels = None
depends_on = None

INDEXES = {
    "ix_messages_pair_id": dict(columns=["sender_id", "receiver_id", "id"]),
    "ix_messages_receiver_unread": dict(
        columns=["receiver_id", "sender_id"],
        postgresql_where=sa.text("is_read = false"),
        sqlite_where=sa.text("is_read = 0"),
    ),
    "ix_messages_receiver_sent": dict(columns=["receiver_id", "sent_at", "id"]),
}


def upgrade():
    existing = {ix["name"] for ix in sa.inspect(op.get_bind()).get_indexes("messages")}
    for name, spec in INDEXES.items():
        if name in existing:
            continue
        spec = dict(spec)
        op.create_index(name, "messages", spec.pop("columns"), **spec)


def downgrade():
    existing = {ix["name"] for ix in sa.inspect(op.get_bind()).get_indexes("messages")}
    for name in INDEXES:
        if name in existing:
            op.drop_index(name, table_name="messages")
