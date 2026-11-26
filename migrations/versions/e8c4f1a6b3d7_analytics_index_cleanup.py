"""analytics index hygiene (audit AN-21)

* user_activity: drop ``idx_user_activity_user_date_score`` (an exact
  duplicate of the ``unique_daily_activity`` index, despite its name it never
  included the score) and ``ix_user_activity_user_id`` (a prefix of that same
  unique index).
* post_views: add ``ix_post_views_post_id_viewed_at`` for the hot
  "views of posts since X" predicate and drop ``ix_post_views_post_id``
  (a prefix of the new index).

The new index is created before the old one is dropped. Every step inspects
the database first, so it is safe whether or not the objects exist.

Revision ID: e8c4f1a6b3d7
Revises: d5e2b8a1c9f3
"""
from alembic import op
import sqlalchemy as sa

revision = "e8c4f1a6b3d7"
down_revision = "d5e2b8a1c9f3"
branch_labels = None
depends_on = None


def _index_names(table):
    insp = sa.inspect(op.get_bind())
    if table not in insp.get_table_names():
        return None
    return {i["name"] for i in insp.get_indexes(table)}


def upgrade():
    names = _index_names("post_views")
    if names is not None:
        if "ix_post_views_post_id_viewed_at" not in names:
            op.create_index("ix_post_views_post_id_viewed_at", "post_views", ["post_id", "viewed_at"])
        if "ix_post_views_post_id" in names:
            op.drop_index("ix_post_views_post_id", table_name="post_views")

    names = _index_names("user_activity")
    if names is not None:
        for redundant in ("idx_user_activity_user_date_score", "ix_user_activity_user_id"):
            if redundant in names:
                op.drop_index(redundant, table_name="user_activity")


def downgrade():
    names = _index_names("user_activity")
    if names is not None:
        if "ix_user_activity_user_id" not in names:
            op.create_index("ix_user_activity_user_id", "user_activity", ["user_id"])
        if "idx_user_activity_user_date_score" not in names:
            op.create_index("idx_user_activity_user_date_score", "user_activity", ["user_id", "activity_date"])

    names = _index_names("post_views")
    if names is not None:
        if "ix_post_views_post_id" not in names:
            op.create_index("ix_post_views_post_id", "post_views", ["post_id"])
        if "ix_post_views_post_id_viewed_at" in names:
            op.drop_index("ix_post_views_post_id_viewed_at", table_name="post_views")
