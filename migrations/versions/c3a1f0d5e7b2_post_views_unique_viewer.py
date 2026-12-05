"""post_views: one row per (user, post); recompute posts.views_count

The previous UniqueConstraint('user_id', 'post_id', 'viewed_at') included the
timestamp, so it never de-duplicated anything. views_count now means unique
viewers (author excluded):

1. drop duplicate rows (keep the earliest per user/post) and the author's own
   rows
2. replace the constraint with UNIQUE (user_id, post_id)
3. recompute posts.views_count from post_views (the weekly reconciliation job
   would have done this anyway; doing it here avoids a visible jump later)

Revision ID: c3a1f0d5e7b2
Revises: c4a81d5e7f20
"""
from alembic import op
import sqlalchemy as sa

revision = "c3a1f0d5e7b2"
down_revision = "c4a81d5e7f20"
branch_labels = None
depends_on = None

OLD = "unique_daily_view"
NEW = "uq_post_views_user_post"


def _unique_names(conn):
    return {uc["name"] for uc in sa.inspect(conn).get_unique_constraints("post_views")}


def upgrade():
    conn = op.get_bind()

    conn.execute(sa.text(
        "DELETE FROM post_views WHERE id NOT IN "
        "(SELECT MIN(id) FROM post_views GROUP BY user_id, post_id)"
    ))
    conn.execute(sa.text(
        "DELETE FROM post_views WHERE user_id IN "
        "(SELECT p.student_id FROM posts p WHERE p.id = post_views.post_id)"
    ))

    names = _unique_names(conn)
    with op.batch_alter_table("post_views") as batch:
        if OLD in names:
            batch.drop_constraint(OLD, type_="unique")
        if NEW not in names:
            batch.create_unique_constraint(NEW, ["user_id", "post_id"])

    conn.execute(sa.text(
        "UPDATE posts SET views_count = "
        "(SELECT COUNT(*) FROM post_views v WHERE v.post_id = posts.id)"
    ))


def downgrade():
    conn = op.get_bind()
    names = _unique_names(conn)
    with op.batch_alter_table("post_views") as batch:
        if NEW in names:
            batch.drop_constraint(NEW, type_="unique")
        if OLD not in names:
            batch.create_unique_constraint(OLD, ["user_id", "post_id", "viewed_at"])
