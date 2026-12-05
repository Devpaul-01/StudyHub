"""threads: per-member read pointer, drop the unused receipts table

Revision ID: c9a2e5d7b130
Revises: b3f8d2a7c914

Audit TH-18. Read state becomes one monotonic pointer per member
(thread_members.last_read_message_id). Existing members are backfilled from
last_read_at: the pointer is the newest message sent at or before that time.
Members who never opened a thread keep NULL (everything unread, as before).

thread_message_read_receipts is dropped: it was written on every mark-as-read
(one row per message per reader) but never read by any code, and it only ever
held the FIRST reader of each message, so it could not answer "who read this".
Downgrade recreates the empty table.
"""
from alembic import op
import sqlalchemy as sa

revision = "c9a2e5d7b130"
down_revision = "b3f8d2a7c914"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)

    if "last_read_message_id" not in {c["name"] for c in insp.get_columns("thread_members")}:
        op.add_column("thread_members", sa.Column("last_read_message_id", sa.Integer(), nullable=True))

    bind.execute(sa.text("""
        UPDATE thread_members
        SET last_read_message_id = (
            SELECT MAX(m.id) FROM thread_messages m
            WHERE m.thread_id = thread_members.thread_id
              AND m.sent_at <= thread_members.last_read_at
        )
        WHERE last_read_at IS NOT NULL AND last_read_message_id IS NULL
    """))

    if "thread_message_read_receipts" in insp.get_table_names():
        op.drop_table("thread_message_read_receipts")


def downgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "thread_message_read_receipts" not in insp.get_table_names():
        op.create_table(
            "thread_message_read_receipts",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("message_id", sa.Integer(), sa.ForeignKey("thread_messages.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("read_at", sa.DateTime()),
        )
        op.create_index("ix_thread_message_read_receipts_message_id", "thread_message_read_receipts", ["message_id"])
        op.create_index("ix_thread_message_read_receipts_user_id", "thread_message_read_receipts", ["user_id"])
    if "last_read_message_id" in {c["name"] for c in insp.get_columns("thread_members")}:
        op.drop_column("thread_members", "last_read_message_id")
