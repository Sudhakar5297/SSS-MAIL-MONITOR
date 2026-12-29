"""Add folder_name and soft-delete columns to deliveries."""

from alembic import op
import sqlalchemy as sa


revision = "202612290001"
down_revision = "202612280005"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    op.add_column("deliveries", sa.Column("folder_name", sa.String(length=160), nullable=True), schema=schema)
    op.add_column("deliveries", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True), schema=schema)
    op.add_column("deliveries", sa.Column("deleted_by", sa.String(length=200), nullable=True), schema=schema)


def downgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    op.drop_column("deliveries", "deleted_by", schema=schema)
    op.drop_column("deliveries", "deleted_at", schema=schema)
    op.drop_column("deliveries", "folder_name", schema=schema)
