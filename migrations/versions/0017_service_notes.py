"""Notes on purchased services.

``note`` 是用户给自己买的服务起的备注（同一套餐买了几份时用来区分），用户中心和后台都能看到；
``admin_note`` 是管理员的内部备注，只在后台接口返回。
"""

import sqlalchemy as sa
from alembic import op

revision = "0017_service_notes"
down_revision = "0016_scrambled_ids"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("user_services", sa.Column("note", sa.String(60), nullable=True))
    op.add_column("user_services", sa.Column("admin_note", sa.String(500), nullable=True))


def downgrade() -> None:
    op.drop_column("user_services", "admin_note")
    op.drop_column("user_services", "note")
