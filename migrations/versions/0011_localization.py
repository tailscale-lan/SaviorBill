"""Language preferences and editor-managed translations."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0011_localization"
down_revision = "0010_provider_amount_limits"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("accounts", sa.Column("locale", sa.String(35), nullable=True))
    for table in ("services", "svc_catalogs", "email_templates"):
        op.add_column(table, sa.Column(
            "translations", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")
        ))


def downgrade() -> None:
    for table in ("services", "svc_catalogs", "email_templates"):
        op.drop_column(table, "translations")
    op.drop_column("accounts", "locale")
