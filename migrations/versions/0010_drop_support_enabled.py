"""删除个人中心“技术支持链接”开关留下的设置

客服链接改为填了就显示，开关换成页脚“技术支持：SaviorBill”的显隐
（ui.client.settings.powered_by），旧值含义不同，不迁移。

Revision ID: 0010_drop_support_enabled
Revises: 0009_drop_system_alerts
Create Date: 2026-12-10 00:00:00.000000
"""

from alembic import op


revision = "0010_drop_support_enabled"
down_revision = "0009_drop_system_alerts"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DELETE FROM settings WHERE key = 'ui.client.settings.support_enabled'")


def downgrade() -> None:
    pass
