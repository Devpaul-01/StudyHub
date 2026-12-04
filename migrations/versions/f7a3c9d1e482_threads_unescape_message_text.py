"""threads: undo write-time HTML escaping of thread message text

Revision ID: f7a3c9d1e482
Revises: e5c2b7a91d03

Audit TH-09. Thread messages used to be passed through bleach.clean() before
being stored, which turned '&', '<' and '>' into '&amp;', '&lt;' and '&gt;';
the client escapes again when rendering, so users saw the entities literally.
New messages are now stored as typed. This migration restores the text of
existing human-written messages (AI messages were never escaped and are left
alone). Order matters: '&amp;' is decoded last so '&amp;lt;' becomes '&lt;'
(a user who really typed '&lt;') and not '<'.

Downgrade is a no-op: re-escaping would be wrong for messages written after
the fix.
"""
from alembic import op
import sqlalchemy as sa

revision = "f7a3c9d1e482"
down_revision = "e5c2b7a91d03"
branch_labels = None
depends_on = None

BATCH = 500


def _unescape(text_value: str) -> str:
    return (
        text_value.replace("&lt;", "<")
                  .replace("&gt;", ">")
                  .replace("&amp;", "&")
    )


def upgrade():
    bind = op.get_bind()
    last_id = 0
    while True:
        rows = bind.execute(
            sa.text(
                "SELECT id, text_content FROM thread_messages "
                "WHERE id > :last AND is_ai_response = :no "
                "AND (text_content LIKE '%&amp;%' OR text_content LIKE '%&lt;%' "
                "     OR text_content LIKE '%&gt;%') "
                "ORDER BY id LIMIT :n"
            ),
            {"last": last_id, "no": False, "n": BATCH},
        ).fetchall()
        if not rows:
            break
        for row_id, content in rows:
            fixed = _unescape(content or "")
            if fixed != content:
                bind.execute(
                    sa.text("UPDATE thread_messages SET text_content = :t WHERE id = :i"),
                    {"t": fixed, "i": row_id},
                )
        last_id = rows[-1][0]


def downgrade():
    pass
