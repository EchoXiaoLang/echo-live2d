"""turns role_uuid avatar_uuid

Revision ID: 20260317_0007
Revises: 20260317_0006
Create Date: 2026-03-17
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op


revision = "20260317_0007"
down_revision = "20260317_0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("turns", sa.Column("role_uuid", sa.dialects.postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("turns", sa.Column("avatar_uuid", sa.dialects.postgresql.UUID(as_uuid=True), nullable=True))
    op.create_foreign_key("fk_turns_role_uuid", "turns", "roles", ["role_uuid"], ["id"])
    op.create_foreign_key("fk_turns_avatar_uuid", "turns", "avatars", ["avatar_uuid"], ["id"])
    op.create_index("ix_turns_role_uuid", "turns", ["role_uuid"], unique=False)
    op.create_index("ix_turns_avatar_uuid", "turns", ["avatar_uuid"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_turns_avatar_uuid", table_name="turns")
    op.drop_index("ix_turns_role_uuid", table_name="turns")
    op.drop_constraint("fk_turns_avatar_uuid", "turns", type_="foreignkey")
    op.drop_constraint("fk_turns_role_uuid", "turns", type_="foreignkey")
    op.drop_column("turns", "avatar_uuid")
    op.drop_column("turns", "role_uuid")

