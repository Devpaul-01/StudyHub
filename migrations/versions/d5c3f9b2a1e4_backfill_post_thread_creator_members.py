"""backfill: creators of post-attached threads become members of their thread

POST /posts/create (thread_enabled) used to create the Thread without a
ThreadMember row for its creator and left member_count at its default of 1, so
the author was not a member of their own thread and the reconciliation job
reported a member_count drift for every such thread. The code now creates the
membership; this adds the missing rows for existing threads and recomputes
member_count for the affected threads.

Revision ID: d5c3f9b2a1e4
Revises: c4b2e8a1d9f3
"""
from alembic import op
import sqlalchemy as sa

revision = "d5c3f9b2a1e4"
down_revision = "c4b2e8a1d9f3"
branch_labels = None
depends_on = None


def upgrade():
    conn = op.get_bind()
    conn.execute(sa.text("""
        INSERT INTO thread_members (thread_id, student_id, role, joined_at, messages_sent)
        SELECT t.id, t.creator_id, 'creator', CURRENT_TIMESTAMP, 0
        FROM threads t
        WHERE t.post_id IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM thread_members m
              WHERE m.thread_id = t.id AND m.student_id = t.creator_id
          )
    """))
    conn.execute(sa.text("""
        UPDATE threads
        SET member_count = (SELECT COUNT(*) FROM thread_members m WHERE m.thread_id = threads.id)
        WHERE post_id IS NOT NULL
    """))


def downgrade():
    # Data backfill; nothing to undo safely (rows are indistinguishable from
    # memberships created by the application afterwards).
    pass
