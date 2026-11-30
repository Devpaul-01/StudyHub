"""drop direct-message columns that nothing reads or writes

messages.subject, parent_message_id, has_thread, thread_reply_count and
related_post_id are never written anywhere in the application (searched
routes, services, static JS, templates and the thread feature, which has its
own table) and were only echoed back as null. Keeping the FK/index
parent_message_id also cost write overhead.

Data safety: each column is dropped only when it holds no meaningful data
(all NULL / false / 0). A column with data is left in place and reported, so
nothing is lost; the model no longer maps it either way, so a column left in
place is harmless.

downgrade() re-adds the columns (empty).

Revision ID: c8d4f2a61b93
Revises: b5e1a93d7c42
"""
import logging

from alembic import op
import sqlalchemy as sa

revision = "c8d4f2a61b93"
down_revision = "b5e1a93d7c42"
branch_labels = None
depends_on = None

log = logging.getLogger("alembic.runtime.migration")

# column -> SQL condition meaning "this row holds real data"
CANDIDATES = {
    "subject": "subject IS NOT NULL AND subject <> ''",
    "parent_message_id": "parent_message_id IS NOT NULL",
    "has_thread": "has_thread IS NOT NULL AND has_thread <> :false_value",
    "thread_reply_count": "thread_reply_count IS NOT NULL AND thread_reply_count <> 0",
    "related_post_id": "related_post_id IS NOT NULL",
}


def _has_data(bind, column) -> bool:
    cond = CANDIDATES[column]
    params = {"false_value": False} if ":false_value" in cond else {}
    return bind.execute(sa.text(f"SELECT 1 FROM messages WHERE {cond} LIMIT 1"), params).first() is not None


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing = {c["name"] for c in insp.get_columns("messages")}
    indexes = {ix["name"] for ix in insp.get_indexes("messages")}

    to_drop = []
    for column in CANDIDATES:
        if column not in existing:
            continue
        if _has_data(bind, column):
            log.warning("messages.%s holds data; leaving the column in place", column)
            continue
        to_drop.append(column)

    if not to_drop:
        return

    with op.batch_alter_table("messages") as batch:
        if "parent_message_id" in to_drop and "ix_messages_parent_message_id" in indexes:
            batch.drop_index("ix_messages_parent_message_id")
        for column in to_drop:
            batch.drop_column(column)


def downgrade():
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("messages")}
    with op.batch_alter_table("messages") as batch:
        if "subject" not in existing:
            batch.add_column(sa.Column("subject", sa.String(200), nullable=True))
        if "parent_message_id" not in existing:
            batch.add_column(sa.Column("parent_message_id", sa.Integer(), nullable=True))
        if "has_thread" not in existing:
            batch.add_column(sa.Column("has_thread", sa.Boolean(), server_default=sa.false()))
        if "thread_reply_count" not in existing:
            batch.add_column(sa.Column("thread_reply_count", sa.Integer(), server_default="0"))
        if "related_post_id" not in existing:
            batch.add_column(sa.Column("related_post_id", sa.Integer(), nullable=True))
