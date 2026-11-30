"""threads: backfill missing creator memberships, recompute member_count,
one thread per post

Revision ID: e5c2b7a91d03
Revises: a8f3c1d5e702

Audit TH-03 / TH-16. Threads created from a post by posts.create_post never got
a ThreadMember(role='creator') row, so their creators could not use them.
"""
from alembic import op
import sqlalchemy as sa

revision = "e5c2b7a91d03"
down_revision = "a8f3c1d5e702"
branch_labels = None
depends_on = None


def upgrade():
    conn = op.get_bind()

    # 1. Creator rows for threads that have none.
    conn.execute(sa.text("""
        INSERT INTO thread_members (thread_id, student_id, role, joined_at, messages_sent)
        SELECT t.id, t.creator_id, 'creator', COALESCE(t.created_at, CURRENT_TIMESTAMP), 0
        FROM threads t
        WHERE NOT EXISTS (
            SELECT 1 FROM thread_members m
            WHERE m.thread_id = t.id AND m.student_id = t.creator_id
        )
    """))

    # 2. member_count must equal the number of member rows.
    conn.execute(sa.text("""
        UPDATE threads
        SET member_count = (
            SELECT COUNT(*) FROM thread_members m WHERE m.thread_id = threads.id
        )
    """))

    # 3. One thread per post. Only create the unique index when existing data
    #    allows it; otherwise keep the (already present) non-unique index and
    #    let the application-level check in thread_service enforce it.
    dupes = conn.execute(sa.text("""
        SELECT COUNT(*) FROM (
            SELECT post_id FROM threads WHERE post_id IS NOT NULL
            GROUP BY post_id HAVING COUNT(*) > 1
        ) d
    """)).scalar()
    if not dupes:
        op.create_index("uq_threads_post_id", "threads", ["post_id"], unique=True)


def downgrade():
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if "uq_threads_post_id" in {i["name"] for i in insp.get_indexes("threads")}:
        op.drop_index("uq_threads_post_id", table_name="threads")
    # The backfilled creator rows are valid data and are intentionally kept.
