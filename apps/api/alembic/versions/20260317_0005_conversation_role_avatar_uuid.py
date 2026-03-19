"""conversations role_uuid avatar_uuid

Revision ID: 20260317_0005
Revises: 20260317_0004
Create Date: 2026-03-17
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op


revision = "20260317_0005"
down_revision = "20260317_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("conversations", sa.Column("role_uuid", sa.dialects.postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("conversations", sa.Column("avatar_uuid", sa.dialects.postgresql.UUID(as_uuid=True), nullable=True))
    op.create_foreign_key("fk_conversations_role_uuid", "conversations", "roles", ["role_uuid"], ["id"])
    op.create_foreign_key("fk_conversations_avatar_uuid", "conversations", "avatars", ["avatar_uuid"], ["id"])
    op.create_index("ix_conversations_role_uuid", "conversations", ["role_uuid"], unique=False)
    op.create_index("ix_conversations_avatar_uuid", "conversations", ["avatar_uuid"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_conversations_avatar_uuid", table_name="conversations")
    op.drop_index("ix_conversations_role_uuid", table_name="conversations")
    op.drop_constraint("fk_conversations_avatar_uuid", "conversations", type_="foreignkey")
    op.drop_constraint("fk_conversations_role_uuid", "conversations", type_="foreignkey")
    op.drop_column("conversations", "avatar_uuid")
    op.drop_column("conversations", "role_uuid")

