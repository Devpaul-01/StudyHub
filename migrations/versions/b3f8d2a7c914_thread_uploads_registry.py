"""thread uploads registry

Revision ID: b3f8d2a7c914
Revises: a9d4e6b2c501

Audit TH-19. Records every file uploaded through the thread attachment
endpoint so that messages can only attach files their sender uploaded to that
thread, unattached uploads can be swept from storage, and the files of deleted
messages/threads can be removed. Safe on databases created from the current
models (the table may already exist).
"""
from alembic import op
import sqlalchemy as sa

revision = "b3f8d2a7c914"
down_revision = "a9d4e6b2c501"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if "thread_uploads" in sa.inspect(bind).get_table_names():
        return
    op.create_table(
        "thread_uploads",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("thread_id", sa.Integer(), sa.ForeignKey("threads.id", ondelete="CASCADE"), nullable=False),
        sa.Column("public_id", sa.String(255), nullable=False, unique=True),
        sa.Column("resource_type", sa.String(20), nullable=False),
        sa.Column("url", sa.String(2048), nullable=False),
        sa.Column("filename", sa.String(255)),
        sa.Column("category", sa.String(20)),
        sa.Column("size", sa.Integer()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("attached_at", sa.DateTime()),
    )
    op.create_index("ix_thread_uploads_user_id", "thread_uploads", ["user_id"])
    op.create_index("ix_thread_uploads_thread_id", "thread_uploads", ["thread_id"])
    op.create_index("ix_thread_uploads_created_at", "thread_uploads", ["created_at"])
    op.create_index("ix_thread_uploads_attached_at", "thread_uploads", ["attached_at"])


def downgrade():
    if "thread_uploads" in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table("thread_uploads")
