"""Restore database-backed direct users for local development login."""

from alembic import op
import sqlalchemy as sa


revision = "202612180006"
down_revision = "202612180005"
branch_labels = None
depends_on = None


def upgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.create_table(
        "local_users",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("username", sa.String(length=128), nullable=False),
        sa.Column("display_name", sa.String(length=200), nullable=False),
        sa.Column("password_salt", sa.String(length=64), nullable=False),
        sa.Column("password_hash", sa.String(length=128), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("username", name="uq_local_user_username"),
        schema=schema,
    )


def downgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.drop_table("local_users", schema=schema)
