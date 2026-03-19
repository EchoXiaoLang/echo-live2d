"""asr_providers tts_providers role bindings

Revision ID: 20260317_0008
Revises: 20260317_0007
Create Date: 2026-03-17
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op


revision = "20260317_0008"
down_revision = "20260317_0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "asr_providers",
        sa.Column("id", sa.dialects.postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("type", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("base_url", sa.String(length=512), nullable=True),
        sa.Column("auth_json", sa.Text(), nullable=True),
        sa.Column("config_json", sa.Text(), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_asr_providers_type", "asr_providers", ["type"], unique=False)

    op.create_table(
        "tts_providers",
        sa.Column("id", sa.dialects.postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("type", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("base_url", sa.String(length=512), nullable=True),
        sa.Column("auth_json", sa.Text(), nullable=True),
        sa.Column("config_json", sa.Text(), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_tts_providers_type", "tts_providers", ["type"], unique=False)

    op.add_column("roles", sa.Column("default_asr_provider_id", sa.dialects.postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column("roles", sa.Column("default_tts_provider_id", sa.dialects.postgresql.UUID(as_uuid=True), nullable=True))
    op.create_foreign_key("fk_roles_default_asr_provider_id", "roles", "asr_providers", ["default_asr_provider_id"], ["id"])
    op.create_foreign_key("fk_roles_default_tts_provider_id", "roles", "tts_providers", ["default_tts_provider_id"], ["id"])
    op.create_index("ix_roles_default_asr_provider_id", "roles", ["default_asr_provider_id"], unique=False)
    op.create_index("ix_roles_default_tts_provider_id", "roles", ["default_tts_provider_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_roles_default_tts_provider_id", table_name="roles")
    op.drop_index("ix_roles_default_asr_provider_id", table_name="roles")
    op.drop_constraint("fk_roles_default_tts_provider_id", "roles", type_="foreignkey")
    op.drop_constraint("fk_roles_default_asr_provider_id", "roles", type_="foreignkey")
    op.drop_column("roles", "default_tts_provider_id")
    op.drop_column("roles", "default_asr_provider_id")

    op.drop_index("ix_tts_providers_type", table_name="tts_providers")
    op.drop_table("tts_providers")
    op.drop_index("ix_asr_providers_type", table_name="asr_providers")
    op.drop_table("asr_providers")

