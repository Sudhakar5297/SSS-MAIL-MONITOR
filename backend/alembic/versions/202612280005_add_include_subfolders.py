"""Add include_subfolders flag to graph_sync_cursors."""

from alembic import op
import sqlalchemy as sa


revision = "202612280005"
down_revision = "202612280004"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    op.add_column(
        "graph_sync_cursors",
        sa.Column("include_subfolders", sa.Boolean(), nullable=False, server_default=sa.false()),
        schema=schema,
    )


def downgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    op.drop_column("graph_sync_cursors", "include_subfolders", schema=schema)
