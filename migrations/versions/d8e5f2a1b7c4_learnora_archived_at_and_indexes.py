"""learnora: ai_conversations.archived_at + make sure its indexes exist

Revision ID: d8e5f2a1b7c4
Revises: d4e8b2c61f07

Why (audit LRN-11, LRN-22):
  * "Delete conversation" is a soft delete. A retention purge needs to know WHEN
    a conversation was archived; last_message_at is the wrong clock (a year-old
    chat archived yesterday would be purged on the first run).
  * The AI tables were created outside Alembic (create_all), so a database that
    predates the composite indexes declared on the model never got them. This
    revision creates them only when missing, so it is safe on every database:
    fresh ones, ones built by create_all, and ones that already have them.

Existing archived rows are stamped archived_at = now, so everyone gets the full
retention window from the deployment rather than an immediate purge.

Large tables: on PostgreSQL run the two CREATE INDEX statements CONCURRENTLY
outside a transaction if ai_conversations is big (see the rollout notes in the
Learnora audit).
"""
from alembic import op
import sqlalchemy as sa

revision = "d8e5f2a1b7c4"
down_revision = "d4e8b2c61f07"
branch_labels = None
depends_on = None

TABLE = "ai_conversations"
INDEXES = {
    "idx_ai_conv_user_archived_lastmsg": ["user_id", "is_archived", "last_message_at"],
    "idx_ai_conv_archived_last_msg": ["is_archived", "last_message_at"],
}


def _inspector():
    return sa.inspect(op.get_bind())


def upgrade():
    insp = _inspector()
    if TABLE not in insp.get_table_names():
        # Fresh database that will get its tables from create_all(); nothing to alter.
        return

    columns = {c["name"] for c in insp.get_columns(TABLE)}
    if "archived_at" not in columns:
        op.add_column(TABLE, sa.Column("archived_at", sa.DateTime(), nullable=True))

    existing = {i["name"] for i in insp.get_indexes(TABLE)}
    for name, cols in INDEXES.items():
        if name not in existing:
            op.create_index(name, TABLE, cols)

    op.get_bind().execute(sa.text(
        "UPDATE ai_conversations SET archived_at = CURRENT_TIMESTAMP "
        "WHERE is_archived = :archived AND archived_at IS NULL"
    ).bindparams(archived=True))


def downgrade():
    insp = _inspector()
    if TABLE in insp.get_table_names() and "archived_at" in {c["name"] for c in insp.get_columns(TABLE)}:
        op.drop_column(TABLE, "archived_at")
    # The indexes are left in place: they are declared on the model and may have
    # existed before this revision.
