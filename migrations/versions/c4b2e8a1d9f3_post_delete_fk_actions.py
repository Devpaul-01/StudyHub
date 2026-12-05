"""foreign-key delete actions so deleting a post/comment can't fail or destroy threads

Before this migration these FKs were NO ACTION:
- deleting a post that had a post_events row, a search_index row, an AI
  conversation reference, or a comment with a helpful mark / like failed with
  an IntegrityError
- the ORM cascaded deletion of a post to its discussion thread, destroying
  the thread's members and messages

After:
  CASCADE   post_events.post_id, search_index.post_id,
            comment_helpful_marks.comment_id, comment_likes.comment_id
  SET NULL  threads.post_id, ai_conversations.related_post_id,
            ai_conversations.related_comment_id

(post_reports.post_id is already SET NULL — reports outlive their content.)
Existing FK constraint names are discovered through the inspector (they were
created by db.create_all()), and missing tables/columns are skipped.

Revision ID: c4b2e8a1d9f3
Revises: c3a1f0d5e7b2
"""
from alembic import op
import sqlalchemy as sa

revision = "c4b2e8a1d9f3"
down_revision = "c3a1f0d5e7b2"
branch_labels = None
depends_on = None

# (table, column, referred table, ondelete)
CHANGES = [
    ("post_events", "post_id", "posts", "CASCADE"),
    ("search_index", "post_id", "posts", "CASCADE"),
    ("comment_helpful_marks", "comment_id", "comments", "CASCADE"),
    ("comment_likes", "comment_id", "comments", "CASCADE"),
    ("threads", "post_id", "posts", "SET NULL"),
    ("ai_conversations", "related_post_id", "posts", "SET NULL"),
    ("ai_conversations", "related_comment_id", "comments", "SET NULL"),
]


def _find_fk(insp, table, column, referred):
    for fk in insp.get_foreign_keys(table):
        if fk["constrained_columns"] == [column] and fk["referred_table"] == referred:
            return fk
    return None


def _swap_fk(conn, table, column, referred, ondelete):
    insp = sa.inspect(conn)
    if table not in insp.get_table_names() or column not in {c["name"] for c in insp.get_columns(table)}:
        return
    fk = _find_fk(insp, table, column, referred)
    if fk is not None:
        if (fk.get("options") or {}).get("ondelete") == ondelete:
            return  # already in the desired state
        if fk.get("name"):
            op.drop_constraint(fk["name"], table, type_="foreignkey")
    op.create_foreign_key(
        f"{table}_{column}_fkey", table, referred, [column], ["id"], ondelete=ondelete,
    )


def upgrade():
    conn = op.get_bind()
    for table, column, referred, ondelete in CHANGES:
        _swap_fk(conn, table, column, referred, ondelete)


def downgrade():
    conn = op.get_bind()
    for table, column, referred, _ in CHANGES:
        insp = sa.inspect(conn)
        if table not in insp.get_table_names():
            continue
        fk = _find_fk(insp, table, column, referred)
        if fk is not None and fk.get("name"):
            op.drop_constraint(fk["name"], table, type_="foreignkey")
        op.create_foreign_key(f"{table}_{column}_fkey", table, referred, [column], ["id"])
