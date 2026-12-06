"""add component_status and system_alerts

Revision ID: 0008_system_alerts
Revises: 0007_service_lifecycle_fields
Create Date: 2026-12-06 00:00:00.000000
"""

from alembic import op
import sqlalchemy as sa


revision = "0008_system_alerts"
down_revision = "0007_service_lifecycle_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "component_status",
        sa.Column("component", sa.String(length=64), primary_key=True),
        sa.Column("title", sa.String(length=255), server_default="", nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False),
        sa.Column("message", sa.Text(), server_default="", nullable=False),
        sa.Column("details", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("trace_id", sa.String(length=64), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_ok_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "system_alerts",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column("kind", sa.String(length=64), nullable=False),
        sa.Column("component", sa.String(length=64), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("message", sa.Text(), server_default="", nullable=False),
        sa.Column("details", sa.JSON(), server_default="{}", nullable=False),
        sa.Column("trace_id", sa.String(length=64), nullable=True),
        sa.Column("notified", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index(op.f("ix_system_alerts_created_at"), "system_alerts", ["created_at"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_system_alerts_created_at"), table_name="system_alerts")
    op.drop_table("system_alerts")
    op.drop_table("component_status")
