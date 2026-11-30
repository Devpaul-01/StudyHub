"""track direct-message uploads

Adds message_uploads so attachments can be tied to the user who uploaded
them and unattached uploads can be swept from storage.

Revision ID: f1c4a7d92b60
Revises: d41e8a6c0f13
"""
from alembic import op
import sqlalchemy as sa

revision = "f1c4a7d92b60"
down_revision = "d41e8a6c0f13"
branch_labels = None
depends_on = None


def upgrade():
    if "message_uploads" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "message_uploads",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("resource_id", sa.String(64), nullable=False),
        sa.Column("public_id", sa.String(255), nullable=False),
        sa.Column("resource_type", sa.String(20), nullable=False),
        sa.Column("url", sa.String(2048), nullable=False),
        sa.Column("filename", sa.String(255)),
        sa.Column("size", sa.Integer()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("attached_at", sa.DateTime()),
        sa.UniqueConstraint("resource_id", name="uq_message_uploads_resource_id"),
        sa.UniqueConstraint("public_id", name="uq_message_uploads_public_id"),
    )
    op.create_index("ix_message_uploads_user_id", "message_uploads", ["user_id"])
    op.create_index("ix_message_uploads_created_at", "message_uploads", ["created_at"])
    op.create_index("ix_message_uploads_attached_at", "message_uploads", ["attached_at"])


def downgrade():
    if "message_uploads" in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table("message_uploads")
