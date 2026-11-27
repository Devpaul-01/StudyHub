"""notification actor, composite index, NOT NULL type

Brings an existing database in line with the notifications audit
(NOTIF-13, NOTIF-14, NOTIF-22):

* notifications.actor_id (nullable FK users.id, ON DELETE SET NULL): who caused
  the notification, so blocked users can be skipped and repeats collapsed
* ix_notifications_user_read_created (user_id, is_read, created_at): the hot
  list / unread-count query
* notifications.notification_type becomes NOT NULL (rows without one are set to
  'unknown' first; every producer sets a type)

The table was created by db.create_all(), not by a migration, so every step
first inspects the database and is safe to run on a database created from the
current models as well as on one that predates them.

Revision ID: a8f3c1d5e702
Revises: c8d4f2a61b93
"""
from alembic import op
import sqlalchemy as sa

revision = "a8f3c1d5e702"
down_revision = "c8d4f2a61b93"
branch_labels = None
depends_on = None

TABLE = "notifications"
INDEX = "ix_notifications_user_read_created"
FK = "fk_notifications_actor_id_users"


def _inspector():
    return sa.inspect(op.get_bind())


def upgrade():
    insp = _inspector()
    if TABLE not in insp.get_table_names():
        return  # nothing to alter; create_all() will build it from the models

    columns = {c["name"]: c for c in insp.get_columns(TABLE)}

    if "actor_id" not in columns:
        with op.batch_alter_table(TABLE) as batch:
            batch.add_column(sa.Column("actor_id", sa.Integer(), nullable=True))
            batch.create_foreign_key(FK, "users", ["actor_id"], ["id"], ondelete="SET NULL")

    op.execute(sa.text("UPDATE notifications SET notification_type = 'unknown' WHERE notification_type IS NULL"))
    if columns["notification_type"]["nullable"]:
        with op.batch_alter_table(TABLE) as batch:
            batch.alter_column("notification_type", existing_type=sa.String(length=50), nullable=False)

    if INDEX not in {i["name"] for i in _inspector().get_indexes(TABLE)}:
        op.create_index(INDEX, TABLE, ["user_id", "is_read", "created_at"])


def downgrade():
    insp = _inspector()
    if TABLE not in insp.get_table_names():
        return
    if INDEX in {i["name"] for i in insp.get_indexes(TABLE)}:
        op.drop_index(INDEX, table_name=TABLE)
    with op.batch_alter_table(TABLE) as batch:
        batch.alter_column("notification_type", existing_type=sa.String(length=50), nullable=True)
        if "actor_id" in {c["name"] for c in insp.get_columns(TABLE)}:
            batch.drop_constraint(FK, type_="foreignkey")
            batch.drop_column("actor_id")
