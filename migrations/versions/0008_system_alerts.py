"""占位：早期版本在这里建过核心告警表

Revision ID: 0008_system_alerts
Revises: 0007_service_lifecycle_fields
Create Date: 2026-12-06 00:00:00.000000
"""


revision = "0008_system_alerts"
down_revision = "0007_service_lifecycle_fields"
branch_labels = None
depends_on = None


# v0.2.6–v0.2.8 用这个版本号建过 component_status 和 system_alerts，
# 告警后来移进了 remnawave 插件。保留版本号，已经升级到这里的库才能继续迁移；
# 表由 0009 删除。
def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
