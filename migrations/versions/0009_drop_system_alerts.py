"""删除早期版本留下的 component_status 和 system_alerts 表

Revision ID: 0009_drop_system_alerts
Revises: 0008_system_alerts
Create Date: 2026-12-06 00:00:00.000000
"""

from alembic import op


revision = "0009_drop_system_alerts"
down_revision = "0008_system_alerts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DROP TABLE IF EXISTS system_alerts")
    op.execute("DROP TABLE IF EXISTS component_status")


def downgrade() -> None:
    pass
