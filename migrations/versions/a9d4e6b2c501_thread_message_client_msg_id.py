"""thread messages: idempotency key for sends

Revision ID: a9d4e6b2c501
Revises: f7a3c9d1e482

Audit TH-12. Adds thread_messages.client_msg_id and a partial unique index on
(thread_id, sender_id, client_msg_id) so a retried send (lost ack, reconnect)
cannot create a second row. Existing rows keep NULL, which the partial index
ignores. Safe to run on databases created from the current models (the column
and index may already exist).
"""
from alembic import op
import sqlalchemy as sa

revision = "a9d4e6b2c501"
down_revision = "f7a3c9d1e482"
branch_labels = None
depends_on = None

INDEX = "uq_thread_msg_client_id"


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)
    cols = {c["name"] for c in insp.get_columns("thread_messages")}
    if "client_msg_id" not in cols:
        op.add_column("thread_messages", sa.Column("client_msg_id", sa.String(64), nullable=True))
    if INDEX not in {i["name"] for i in insp.get_indexes("thread_messages")}:
        op.create_index(
            INDEX, "thread_messages", ["thread_id", "sender_id", "client_msg_id"],
            unique=True,
            postgresql_where=sa.text("client_msg_id IS NOT NULL"),
            sqlite_where=sa.text("client_msg_id IS NOT NULL"),
        )


def downgrade():
    insp = sa.inspect(op.get_bind())
    if INDEX in {i["name"] for i in insp.get_indexes("thread_messages")}:
        op.drop_index(INDEX, table_name="thread_messages")
    if "client_msg_id" in {c["name"] for c in insp.get_columns("thread_messages")}:
        op.drop_column("thread_messages", "client_msg_id")
