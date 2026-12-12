"""支付渠道的单笔金额上下限

易支付等网关对单笔金额有限制，超出时下单后才报错；渠道上记下限额，
下单前就能拦住并在前台隐藏不可用的支付方式。

Revision ID: 0011_provider_amount_limits
Revises: 0010_drop_support_enabled
Create Date: 2026-12-12 00:00:00.000000
"""

import sqlalchemy as sa
from alembic import op


revision = "0011_provider_amount_limits"
down_revision = "0010_drop_support_enabled"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("pay_providers", sa.Column("min_amount", sa.Numeric(12, 2), nullable=True))
    op.add_column("pay_providers", sa.Column("max_amount", sa.Numeric(12, 2), nullable=True))


def downgrade() -> None:
    op.drop_column("pay_providers", "max_amount")
    op.drop_column("pay_providers", "min_amount")
