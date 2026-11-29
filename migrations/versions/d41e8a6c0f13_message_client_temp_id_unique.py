"""make direct-message sends idempotent

Adds a partial unique index on messages (sender_id, client_temp_id) so a
retried send (same client_temp_id) cannot create a second row. Existing
duplicates are resolved first: the earliest message of each duplicate group
keeps its client_temp_id and the later ones have it cleared (the messages
themselves are kept). Empty strings are normalised to NULL.

Safe on databases created from the current models (the index may already
exist).

Revision ID: d41e8a6c0f13
Revises: d8e5f2a1b7c4
"""
from alembic import op
import sqlalchemy as sa

revision = "d41e8a6c0f13"
down_revision = "d8e5f2a1b7c4"
branch_labels = None
depends_on = None

INDEX = "uq_messages_sender_client_temp"


def _index_exists(bind) -> bool:
    insp = sa.inspect(bind)
    return INDEX in {ix["name"] for ix in insp.get_indexes("messages")}


def upgrade():
    bind = op.get_bind()
    if _index_exists(bind):
        return

    bind.execute(sa.text("UPDATE messages SET client_temp_id = NULL WHERE client_temp_id = ''"))
    bind.execute(sa.text("""
        UPDATE messages SET client_temp_id = NULL
        WHERE client_temp_id IS NOT NULL
          AND id NOT IN (
              SELECT MIN(id) FROM messages
              WHERE client_temp_id IS NOT NULL
              GROUP BY sender_id, client_temp_id
          )
    """))

    op.create_index(
        INDEX, "messages", ["sender_id", "client_temp_id"], unique=True,
        postgresql_where=sa.text("client_temp_id IS NOT NULL"),
        sqlite_where=sa.text("client_temp_id IS NOT NULL"),
    )


def downgrade():
    if _index_exists(op.get_bind()):
        op.drop_index(INDEX, table_name="messages")
