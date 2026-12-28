"""Add full granular RBAC permissions and soft-delete columns."""

from uuid import uuid4

from alembic import op
import sqlalchemy as sa


revision = "202612280001"
down_revision = "202612180007"
branch_labels = None
depends_on = None


NEW_PERMISSIONS = [
    ("mailboxes.create", "Mailboxes", "Create mailboxes", "Onboard and create monitored mailboxes."),
    ("mailboxes.edit", "Mailboxes", "Edit mailboxes", "Edit mailbox configuration, category, and SLA thresholds."),
    ("mailboxes.delete", "Mailboxes", "Soft delete mailboxes", "Soft delete monitored mailboxes."),
    ("mailboxes.permanent_delete", "Mailboxes", "Permanent delete mailboxes", "Permanently delete mailboxes (Admin/Super Admin only)."),
    ("connector.test", "Connector", "Test connector", "Test Microsoft Graph access for mailboxes."),
    ("users.view", "Users", "View users", "View direct users and Entra principals."),
    ("users.create", "Users", "Create users", "Create direct users and Entra principals."),
    ("users.edit", "Users", "Edit users", "Edit user details, passwords, and enabled state."),
    ("users.delete", "Users", "Soft delete users", "Soft delete users and principals."),
    ("users.permanent_delete", "Users", "Permanent delete users", "Permanently delete users and principals (Admin/Super Admin only)."),
    ("roles.view", "Roles", "View roles", "View application roles and permissions."),
    ("roles.create", "Roles", "Create roles", "Create custom application roles."),
    ("roles.edit", "Roles", "Edit roles", "Edit role name, description, and assigned permissions."),
    ("roles.delete", "Roles", "Soft delete roles", "Soft delete custom application roles."),
    ("roles.permanent_delete", "Roles", "Permanent delete roles", "Permanently delete custom roles (Admin/Super Admin only)."),
    ("grants.view", "Mailbox Grants", "View mailbox grants", "View mailbox-level user/group grants."),
    ("grants.create", "Mailbox Grants", "Create mailbox grants", "Assign mailbox-level user/group grants."),
    ("grants.edit", "Mailbox Grants", "Edit mailbox grants", "Edit mailbox-level grant permissions and status."),
    ("grants.delete", "Mailbox Grants", "Soft delete mailbox grants", "Soft delete mailbox-level grants."),
    ("grants.permanent_delete", "Mailbox Grants", "Permanent delete mailbox grants", "Permanently delete mailbox grants (Admin/Super Admin only)."),
]

ROLE_DEFAULT_PERMISSIONS = {
    "super_administrator": [item[0] for item in NEW_PERMISSIONS],
    "administrator": [item[0] for item in NEW_PERMISSIONS],
    "supervisor": [
        "users.view",
        "roles.view",
        "grants.view",
        "connector.test",
    ],
    "engineer": [
        "roles.view",
    ],
    "management_tv": [],
}

SOFT_DELETE_TABLES = [
    "mailboxes",
    "mailbox_grants",
    "rbac_roles",
    "rbac_principals",
    "local_users",
]


def upgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    prefix = f"{schema}." if schema else ""

    for table in SOFT_DELETE_TABLES:
        op.add_column(table, sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True), schema=schema)
        op.add_column(table, sa.Column("deleted_by", sa.String(length=200), nullable=True), schema=schema)

    existing_keys = {
        row[0]
        for row in bind.execute(sa.text(f"SELECT key FROM {prefix}rbac_permissions")).fetchall()
    }
    perm_ids = {
        row[1]: row[0]
        for row in bind.execute(sa.text(f"SELECT id, key FROM {prefix}rbac_permissions")).fetchall()
    }

    for key, feature, name, description in NEW_PERMISSIONS:
        if key not in existing_keys:
            perm_id = str(uuid4())
            perm_ids[key] = perm_id
            bind.execute(
                sa.text(
                    f"INSERT INTO {prefix}rbac_permissions (id, key, feature, name, description, enabled) "
                    "VALUES (:id, :key, :feature, :name, :description, :enabled)"
                ),
                {
                    "id": perm_id,
                    "key": key,
                    "feature": feature,
                    "name": name,
                    "description": description,
                    "enabled": True,
                },
            )

    roles = {
        row[1]: row[0]
        for row in bind.execute(sa.text(f"SELECT id, key FROM {prefix}rbac_roles")).fetchall()
    }
    existing_links = {
        (row[0], row[1])
        for row in bind.execute(sa.text(f"SELECT role_id, permission_id FROM {prefix}rbac_role_permissions")).fetchall()
    }

    for role_key, keys in ROLE_DEFAULT_PERMISSIONS.items():
        role_id = roles.get(role_key)
        if not role_id:
            continue
        for perm_key in keys:
            perm_id = perm_ids.get(perm_key)
            if not perm_id or (role_id, perm_id) in existing_links:
                continue
            bind.execute(
                sa.text(
                    f"INSERT INTO {prefix}rbac_role_permissions (role_id, permission_id) "
                    "VALUES (:role_id, :permission_id)"
                ),
                {"role_id": role_id, "permission_id": perm_id},
            )


def downgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    for table in SOFT_DELETE_TABLES:
        op.drop_column(table, "deleted_by", schema=schema)
        op.drop_column(table, "deleted_at", schema=schema)
