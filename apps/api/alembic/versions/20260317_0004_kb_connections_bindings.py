"""kb_connections kb_bindings

Revision ID: 20260317_0004
Revises: 20260317_0003
Create Date: 2026-03-17
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op


revision = "20260317_0004"
down_revision = "20260317_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "kb_connections",
        sa.Column("id", sa.dialects.postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("type", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("base_url", sa.String(length=512), nullable=True),
        sa.Column("auth_json", sa.Text(), nullable=True),
        sa.Column("config_json", sa.Text(), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_kb_connections_type", "kb_connections", ["type"], unique=False)

    op.create_table(
        "kb_bindings",
        sa.Column("id", sa.dialects.postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("role_id", sa.dialects.postgresql.UUID(as_uuid=True), sa.ForeignKey("roles.id"), nullable=False),
        sa.Column(
            "kb_connection_id",
            sa.dialects.postgresql.UUID(as_uuid=True),
            sa.ForeignKey("kb_connections.id"),
            nullable=False,
        ),
        sa.Column("filter_json", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
    )
    op.create_index("ix_kb_bindings_role_id", "kb_bindings", ["role_id"], unique=False)
    op.create_index("ix_kb_bindings_kb_connection_id", "kb_bindings", ["kb_connection_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_kb_bindings_kb_connection_id", table_name="kb_bindings")
    op.drop_index("ix_kb_bindings_role_id", table_name="kb_bindings")
    op.drop_table("kb_bindings")
    op.drop_index("ix_kb_connections_type", table_name="kb_connections")
    op.drop_table("kb_connections")

