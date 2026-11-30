"""one-time cleanup of legacy direct-message data

1. Bodies: send_message used to pass text through bleach.clean(), which
   HTML-escaped &, < and > at write time, and the client escaped again at
   render time (users saw '&amp;', '&lt;3'). Text is now stored as typed, so
   existing rows are unescaped once.
2. client_temp_id values that are not a short token ([A-Za-z0-9_-]{1,64}) are
   cleared; they were client-controlled and echoed to the recipient.
3. Attachments: items whose url is not http(s) (e.g. javascript:) are dropped
   from messages.resources; messages left without attachments store NULL.

Idempotent in practice (a second run finds nothing to change except text that
genuinely contains an entity such as '&amp;' - see downgrade note). Batched.
downgrade() is a no-op: the original escaping can't be reconstructed.

Revision ID: b5e1a93d7c42
Revises: a2f6d8c13e57
"""
import html
import re

from alembic import op
import sqlalchemy as sa

revision = "b5e1a93d7c42"
down_revision = "a2f6d8c13e57"
branch_labels = None
depends_on = None

BATCH = 1000
_TOKEN = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
_ENTITY = re.compile(r"&(amp|lt|gt|quot|#39);")
_SAFE_URL = re.compile(r"^https?://", re.IGNORECASE)

messages = sa.table(
    "messages",
    sa.column("id", sa.Integer),
    sa.column("body", sa.Text),
    sa.column("client_temp_id", sa.String),
    sa.column("resources", sa.JSON),
)


def _clean_resources(resources):
    if not isinstance(resources, list):
        return resources, False
    kept = []
    for item in resources:
        url = item if isinstance(item, str) else (item.get("url") if isinstance(item, dict) else None)
        if isinstance(url, str) and _SAFE_URL.match(url.strip()):
            kept.append(item)
    return (kept or None), (kept != resources)


def upgrade():
    bind = op.get_bind()
    last_id = 0
    while True:
        rows = bind.execute(
            sa.select(messages.c.id, messages.c.body, messages.c.client_temp_id, messages.c.resources)
            .where(messages.c.id > last_id)
            .order_by(messages.c.id)
            .limit(BATCH)
        ).fetchall()
        if not rows:
            break
        for row in rows:
            last_id = row.id
            changes = {}

            body = row.body
            if body and body != "[Message deleted]" and _ENTITY.search(body):
                unescaped = html.unescape(body)
                if unescaped != body:
                    changes["body"] = unescaped

            if row.client_temp_id is not None and not _TOKEN.match(row.client_temp_id):
                changes["client_temp_id"] = None

            if row.resources:
                cleaned, changed = _clean_resources(row.resources)
                if changed:
                    # SQL NULL, not the JSON value null
                    changes["resources"] = sa.null() if cleaned is None else cleaned

            if changes:
                bind.execute(sa.update(messages).where(messages.c.id == row.id).values(**changes))


def downgrade():
    # Not reversible: re-escaping would also escape text that was always plain.
    pass
