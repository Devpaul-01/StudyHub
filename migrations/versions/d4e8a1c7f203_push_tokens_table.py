"""per-device push tokens

Revision ID: d4e8a1c7f203
Revises: a9f6c2d8e3b7
Create Date: 2026-12-22 00:00:00.000000

Replaces the single users.fcm_token column with a push_tokens table, one row per device, so a
person signed in on several devices gets push on all of them and can switch one off without
affecting the others. Existing tokens are copied across before the column is dropped.
"""
from alembic import op
import sqlalchemy as sa


revision = 'd4e8a1c7f203'
down_revision = 'a9f6c2d8e3b7'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'push_tokens',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('token', sa.String(length=500), nullable=False),
        sa.Column('device_label', sa.String(length=100), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column('last_used_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint('token', name='uq_push_tokens_token'),
    )
    op.create_index('ix_push_tokens_user_id', 'push_tokens', ['user_id'])
    # A token can only belong to one account; if the old column ever held the same one twice, keep
    # the lowest user id.
    op.execute(
        "INSERT INTO push_tokens (user_id, token) "
        "SELECT MIN(id), fcm_token FROM users "
        "WHERE fcm_token IS NOT NULL AND fcm_token <> '' GROUP BY fcm_token"
    )
    with op.batch_alter_table('users') as batch:
        batch.drop_column('fcm_token')


def downgrade():
    with op.batch_alter_table('users') as batch:
        batch.add_column(sa.Column('fcm_token', sa.String(length=500), nullable=True))
    # The old column holds one token per user: keep each user's newest device.
    op.execute(
        "UPDATE users SET fcm_token = ("
        "SELECT token FROM push_tokens WHERE push_tokens.user_id = users.id "
        "ORDER BY push_tokens.id DESC LIMIT 1)"
    )
    op.drop_index('ix_push_tokens_user_id', table_name='push_tokens')
    op.drop_table('push_tokens')
