"""composite indexes for keyset feed pagination

The feed orders by (posted_at DESC, id DESC) and filters by post_type,
department or author; only single-column indexes existed. Indexes are created
only if missing (idempotent). On a very large posts table prefer running the
CREATE INDEX statements CONCURRENTLY outside a transaction first, then this
migration is a no-op.

Revision ID: e6d4a0c3b7f5
Revises: d5c3f9b2a1e4
"""
from alembic import op
import sqlalchemy as sa

revision = "e6d4a0c3b7f5"
down_revision = "d5c3f9b2a1e4"
branch_labels = None
depends_on = None

INDEXES = [
    ("idx_posts_posted_at_id", ["posted_at", "id"]),
    ("idx_posts_type_posted_at", ["post_type", "posted_at"]),
    ("idx_posts_dept_posted_at", ["department", "posted_at"]),
    ("idx_posts_student_posted_at", ["student_id", "posted_at"]),
]


def upgrade():
    existing = {ix["name"] for ix in sa.inspect(op.get_bind()).get_indexes("posts")}
    for name, cols in INDEXES:
        if name not in existing:
            op.create_index(name, "posts", cols)


def downgrade():
    existing = {ix["name"] for ix in sa.inspect(op.get_bind()).get_indexes("posts")}
    for name, _ in INDEXES:
        if name in existing:
            op.drop_index(name, table_name="posts")
