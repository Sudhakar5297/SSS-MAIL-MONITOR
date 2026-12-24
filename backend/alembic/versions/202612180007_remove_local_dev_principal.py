"""Remove the obsolete environment-backed local-dev principal."""

from alembic import op


revision = "202612180007"
down_revision = "202612180006"
branch_labels = None
depends_on = None

LOCAL_PRINCIPAL_ROW_ID = "20000000-0000-4000-8000-000000000001"


def upgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    prefix = f"{schema}." if schema else ""
    op.execute(
        f"DELETE FROM {prefix}rbac_user_roles "
        f"WHERE principal_id = '{LOCAL_PRINCIPAL_ROW_ID}'"
    )
    op.execute(
        f"DELETE FROM {prefix}rbac_principals "
        f"WHERE id = '{LOCAL_PRINCIPAL_ROW_ID}'"
    )


def downgrade():
    pass
