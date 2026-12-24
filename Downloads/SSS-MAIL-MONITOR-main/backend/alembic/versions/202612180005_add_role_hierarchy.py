"""Add role hierarchy and remove database-backed local users."""

from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa


revision = "202612180005"
down_revision = "202612180004"
branch_labels = None
depends_on = None

SUPER_ROLE_ID = "10000000-0000-4000-8000-000000000005"
LOCAL_PRINCIPAL_ID = "0105e80b-5833-53bd-8b4f-cd189a9e1794"
LOCAL_PRINCIPAL_ROW_ID = "20000000-0000-4000-8000-000000000001"
LOCAL_SUPER_ASSIGNMENT_ID = "30000000-0000-4000-8000-000000000005"


def _table(name, schema, *columns):
    return sa.table(
        name,
        *[sa.column(column) for column in columns],
        schema=schema,
    )


def upgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.drop_table("local_users", schema=schema)
    op.add_column(
        "rbac_roles",
        sa.Column("hierarchy_level", sa.Integer(), nullable=False, server_default="0"),
        schema=schema,
    )
    op.create_check_constraint(
        "ck_rbac_role_hierarchy_level",
        "rbac_roles",
        "hierarchy_level >= 0 AND hierarchy_level <= 100",
        schema=schema,
    )

    role_table = _table(
        "rbac_roles",
        schema,
        "id",
        "key",
        "name",
        "description",
        "is_system",
        "enabled",
        "created_at",
        "hierarchy_level",
    )
    now = datetime(2026, 12, 21, tzinfo=timezone.utc)
    op.bulk_insert(role_table, [{
        "id": SUPER_ROLE_ID,
        "key": "super_administrator",
        "name": "Super Administrator",
        "description": "Top-level role that controls every application role.",
        "is_system": True,
        "enabled": True,
        "created_at": now,
        "hierarchy_level": 100,
    }])

    op.execute(
        f"UPDATE {schema + '.' if schema else ''}rbac_roles "
        "SET hierarchy_level = CASE key "
        "WHEN 'administrator' THEN 80 "
        "WHEN 'supervisor' THEN 60 "
        "WHEN 'engineer' THEN 40 "
        "WHEN 'management_tv' THEN 20 "
        "WHEN 'super_administrator' THEN 100 "
        "ELSE 50 END"
    )

    role_permission_table = _table(
        "rbac_role_permissions",
        schema,
        "role_id",
        "permission_id",
    )
    op.bulk_insert(
        role_permission_table,
        [
            {
                "role_id": SUPER_ROLE_ID,
                "permission_id": permission_id,
            }
            for permission_id in [
                f"40000000-0000-4000-8000-{index:012d}"
                for index in range(1, 16)
            ]
        ],
    )

    assignment_table = _table(
        "rbac_user_roles",
        schema,
        "id",
        "principal_id",
        "role_id",
        "assigned_at",
        "assigned_by",
    )
    op.bulk_insert(assignment_table, [{
        "id": LOCAL_SUPER_ASSIGNMENT_ID,
        "principal_id": LOCAL_PRINCIPAL_ROW_ID,
        "role_id": SUPER_ROLE_ID,
        "assigned_at": now,
        "assigned_by": "migration",
    }])


def downgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.execute(
        f"DELETE FROM {schema + '.' if schema else ''}rbac_user_roles "
        f"WHERE id = '{LOCAL_SUPER_ASSIGNMENT_ID}'"
    )
    op.execute(
        f"DELETE FROM {schema + '.' if schema else ''}rbac_role_permissions "
        f"WHERE role_id = '{SUPER_ROLE_ID}'"
    )
    op.execute(
        f"DELETE FROM {schema + '.' if schema else ''}rbac_roles "
        f"WHERE id = '{SUPER_ROLE_ID}'"
    )
    op.drop_constraint(
        "ck_rbac_role_hierarchy_level",
        "rbac_roles",
        schema=schema,
    )
    op.drop_column("rbac_roles", "hierarchy_level", schema=schema)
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
