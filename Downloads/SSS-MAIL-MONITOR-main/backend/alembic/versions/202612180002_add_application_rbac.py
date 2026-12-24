"""Add application RBAC roles, permissions, and user assignments."""

from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa


revision = "202612180002"
down_revision = "202612180001"
branch_labels = None
depends_on = None

LOCAL_TENANT_ID = "00000000-0000-0000-0000-000000000001"
LOCAL_PRINCIPAL_ID = "0105e80b-5833-53bd-8b4f-cd189a9e1794"
ADMIN_ROLE_ID = "10000000-0000-4000-8000-000000000001"
LOCAL_PRINCIPAL_ROW_ID = "20000000-0000-4000-8000-000000000001"
LOCAL_ASSIGNMENT_ID = "30000000-0000-4000-8000-000000000001"

PERMISSIONS = [
    ("dashboard.view", "Dashboard", "View dashboard", "View the operations dashboard."),
    ("dashboard.aggregate", "Dashboard", "View aggregate dashboard", "View aggregate-only dashboard metrics."),
    ("mailboxes.view", "Mailboxes", "View mailboxes", "View assigned mailbox status and metadata."),
    ("mailboxes.configure", "Mailboxes", "Configure mailboxes", "Configure mailbox onboarding and policy."),
    ("deliveries.view", "Deliveries", "View deliveries", "View assigned delivery metadata."),
    ("deliveries.acknowledge", "Deliveries", "Acknowledge deliveries", "Explicitly acknowledge assigned deliveries."),
    ("deliveries.reopen", "Deliveries", "Reopen deliveries", "Reopen acknowledged deliveries with a reason."),
    ("history.view", "History", "View audit history", "View assigned audit history."),
    ("history.export", "History", "Export audit history", "Export scoped audit history."),
    ("connector.view", "Connector", "View connector", "View Microsoft 365 connector status."),
    ("connector.configure", "Connector", "Configure connector", "Configure Microsoft 365 ingestion."),
    ("settings.view", "Settings", "View settings", "View application settings."),
    ("settings.configure", "Settings", "Configure settings", "Manage application settings."),
    ("rbac.manage", "Access", "Manage access", "Create roles and assign permissions to users."),
    ("tv.view", "TV Display", "View TV display", "Use the aggregate-only TV display."),
]


def _table(name, schema, *columns):
    return sa.table(
        name,
        *[sa.column(column) for column in columns],
        schema=schema,
    )


def upgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.create_table(
        "rbac_permissions",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("feature", sa.String(length=80), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=1000), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key", name="uq_rbac_permission_key"),
        schema=schema,
    )
    op.create_table(
        "rbac_roles",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=1000), nullable=False),
        sa.Column("is_system", sa.Boolean(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key", name="uq_rbac_role_key"),
        schema=schema,
    )
    op.create_table(
        "rbac_role_permissions",
        sa.Column("role_id", sa.String(length=36), nullable=False),
        sa.Column("permission_id", sa.String(length=36), nullable=False),
        sa.ForeignKeyConstraint(
            ["role_id"], [f"{schema}.rbac_roles.id" if schema else "rbac_roles.id"],
            name="fk_rbac_role_permission_role",
        ),
        sa.ForeignKeyConstraint(
            ["permission_id"], [f"{schema}.rbac_permissions.id" if schema else "rbac_permissions.id"],
            name="fk_rbac_role_permission_permission",
        ),
        sa.PrimaryKeyConstraint("role_id", "permission_id"),
        sa.UniqueConstraint("role_id", "permission_id", name="uq_rbac_role_permission"),
        schema=schema,
    )
    op.create_table(
        "rbac_principals",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("tenant_id", sa.String(length=36), nullable=False),
        sa.Column("principal_id", sa.String(length=36), nullable=False),
        sa.Column("display_name", sa.String(length=200), nullable=False),
        sa.Column("email", sa.String(length=254), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("tenant_id", "principal_id", name="uq_rbac_principal_tenant_id"),
        schema=schema,
    )
    op.create_table(
        "rbac_user_roles",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("principal_id", sa.String(length=36), nullable=False),
        sa.Column("role_id", sa.String(length=36), nullable=False),
        sa.Column("assigned_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("assigned_by", sa.String(length=200), nullable=False),
        sa.ForeignKeyConstraint(
            ["principal_id"], [f"{schema}.rbac_principals.id" if schema else "rbac_principals.id"],
            name="fk_rbac_user_role_principal",
        ),
        sa.ForeignKeyConstraint(
            ["role_id"], [f"{schema}.rbac_roles.id" if schema else "rbac_roles.id"],
            name="fk_rbac_user_role_role",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("principal_id", "role_id", name="uq_rbac_user_role"),
        schema=schema,
    )

    now = datetime(2026, 12, 18, tzinfo=timezone.utc)
    permission_rows = []
    permission_ids = {}
    for index, (key, feature, name, description) in enumerate(PERMISSIONS, start=1):
        permission_id = f"40000000-0000-4000-8000-{index:012d}"
        permission_ids[key] = permission_id
        permission_rows.append({
            "id": permission_id,
            "key": key,
            "feature": feature,
            "name": name,
            "description": description,
            "enabled": True,
        })
    op.bulk_insert(
        _table("rbac_permissions", schema, "id", "key", "feature", "name", "description", "enabled"),
        permission_rows,
    )

    role_rows = [
        {
            "id": ADMIN_ROLE_ID,
            "key": "administrator",
            "name": "Administrator",
            "description": "Full application administration.",
            "is_system": True,
            "enabled": True,
            "created_at": now,
        },
        {
            "id": "10000000-0000-4000-8000-000000000002",
            "key": "engineer",
            "name": "Engineer",
            "description": "View and acknowledge assigned mailbox deliveries.",
            "is_system": True,
            "enabled": True,
            "created_at": now,
        },
        {
            "id": "10000000-0000-4000-8000-000000000003",
            "key": "supervisor",
            "name": "Supervisor",
            "description": "Operate assigned mailboxes and reopen acknowledged deliveries.",
            "is_system": True,
            "enabled": True,
            "created_at": now,
        },
        {
            "id": "10000000-0000-4000-8000-000000000004",
            "key": "management_tv",
            "name": "Management TV",
            "description": "Aggregate-only management display.",
            "is_system": True,
            "enabled": True,
            "created_at": now,
        },
    ]
    op.bulk_insert(
        _table("rbac_roles", schema, "id", "key", "name", "description", "is_system", "enabled", "created_at"),
        role_rows,
    )

    role_permission_rows = []
    role_permissions = {
        ADMIN_ROLE_ID: set(permission_ids),
        "10000000-0000-4000-8000-000000000002": {
            "dashboard.view", "mailboxes.view", "deliveries.view", "deliveries.acknowledge",
        },
        "10000000-0000-4000-8000-000000000003": {
            "dashboard.view", "mailboxes.view", "deliveries.view", "deliveries.acknowledge",
            "deliveries.reopen", "history.view",
        },
        "10000000-0000-4000-8000-000000000004": {
            "dashboard.aggregate", "tv.view",
        },
    }
    for role_id, keys in role_permissions.items():
        for key in keys:
            role_permission_rows.append({
                "role_id": role_id,
                "permission_id": permission_ids[key],
            })
    op.bulk_insert(
        _table("rbac_role_permissions", schema, "role_id", "permission_id"),
        role_permission_rows,
    )

    op.bulk_insert(
        _table("rbac_principals", schema, "id", "tenant_id", "principal_id", "display_name", "email", "enabled", "created_at"),
        [{
            "id": LOCAL_PRINCIPAL_ROW_ID,
            "tenant_id": LOCAL_TENANT_ID,
            "principal_id": LOCAL_PRINCIPAL_ID,
            "display_name": "Local Development Operator",
            "email": "local-dev",
            "enabled": True,
            "created_at": now,
        }],
    )
    op.bulk_insert(
        _table("rbac_user_roles", schema, "id", "principal_id", "role_id", "assigned_at", "assigned_by"),
        [{
            "id": LOCAL_ASSIGNMENT_ID,
            "principal_id": LOCAL_PRINCIPAL_ROW_ID,
            "role_id": ADMIN_ROLE_ID,
            "assigned_at": now,
            "assigned_by": "migration",
        }],
    )


def downgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.drop_table("rbac_user_roles", schema=schema)
    op.drop_table("rbac_principals", schema=schema)
    op.drop_table("rbac_role_permissions", schema=schema)
    op.drop_table("rbac_roles", schema=schema)
    op.drop_table("rbac_permissions", schema=schema)
