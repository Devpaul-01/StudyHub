"""comment_helpful_marks.is_active and the non-negative reputation constraint

Revision ID: c4a81d5e7f20
Revises: c9a2e5d7b130

Schema drift fix: ``comment_helpful_marks.is_active`` is declared on the
model but was never migrated, and ``db.create_all()`` never alters an
existing table. Databases created before the column was added therefore
fail on every ``CommentHelpfulMark`` query (mark-helpful and comment
listings). Every step is guarded with an inspector check so the revision is
safe on databases built by ``create_all()`` (which may already have some of
these objects) as well as on older ones.
"""
from alembic import op
import sqlalchemy as sa

revision = "c4a81d5e7f20"
down_revision = "c9a2e5d7b130"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    insp = sa.inspect(bind)

    # 1. comment_helpful_marks.is_active (existing rows are active marks).
    if "is_active" not in {c["name"] for c in insp.get_columns("comment_helpful_marks")}:
        with op.batch_alter_table("comment_helpful_marks") as batch:
            batch.add_column(sa.Column(
                "is_active", sa.Boolean(), nullable=False, server_default=sa.true(),
            ))

    # 2. Redundant single-column index (covered by idx_rep_history_user_date).
    if "ix_reputation_history_user_id" in {i["name"] for i in insp.get_indexes("reputation_history")}:
        op.drop_index("ix_reputation_history_user_id", table_name="reputation_history")

    # 3. Non-negative reputation backstop. Clamp any legacy negatives first
    #    so the constraint can be created.
    bind.execute(sa.text("UPDATE users SET reputation = 0 WHERE reputation < 0"))
    if "ck_users_reputation_non_negative" not in {
        c["name"] for c in insp.get_check_constraints("users")
    }:
        with op.batch_alter_table("users") as batch:
            batch.create_check_constraint(
                "ck_users_reputation_non_negative", "reputation >= 0"
            )


def downgrade():
    with op.batch_alter_table("users") as batch:
        batch.drop_constraint("ck_users_reputation_non_negative", type_="check")
    op.create_index("ix_reputation_history_user_id", "reputation_history", ["user_id"])
    with op.batch_alter_table("comment_helpful_marks") as batch:
        batch.drop_column("is_active")
