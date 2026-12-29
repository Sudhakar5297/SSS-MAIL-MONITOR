"""Remove obsolete Mailbox Access permissions and add Reports & SLA Breaches permissions."""

from uuid import uuid4

from alembic import op
import sqlalchemy as sa


revision = "202612280004"
down_revision = "202612280003"
branch_labels = None
depends_on = None


OBSOLETE_KEYS = [
    "grants.view",
    "grants.create",
    "grants.edit",
    "grants.delete",
    "grants.permanent_delete",
]

NEW_PERMISSIONS = [
    ("reports.view", "Reports", "View Reports", "Open and view interactive SLA reports and charts."),
    ("reports.export", "Reports", "Export Reports", "Download CSV reports and print PDF summaries."),
    ("sla_breaches.view", "SLA Breaches", "View SLA Breaches", "View overdue emails and SLA breach durations."),
    ("sla_breaches.export", "SLA Breaches", "Export SLA Breaches", "Export SLA breach logs to CSV."),
]

ROLE_DEFAULTS = {
    "super_administrator": ["reports.view", "reports.export", "sla_breaches.view", "sla_breaches.export"],
    "administrator": ["reports.view", "reports.export", "sla_breaches.view", "sla_breaches.export"],
    "supervisor": ["reports.view", "reports.export", "sla_breaches.view", "sla_breaches.export"],
    "engineer": ["reports.view", "sla_breaches.view"],
}


def upgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    prefix = f"{schema}." if schema else ""

    for key in OBSOLETE_KEYS:
        row = bind.execute(
            sa.text(f"SELECT id FROM {prefix}rbac_permissions WHERE key = :key"),
            {"key": key},
        ).first()
        if row is not None:
            bind.execute(
                sa.text(f"DELETE FROM {prefix}rbac_role_permissions WHERE permission_id = :pid"),
                {"pid": row[0]},
            )
            bind.execute(
                sa.text(f"DELETE FROM {prefix}rbac_permissions WHERE id = :pid"),
                {"pid": row[0]},
            )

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

    for role_key, keys in ROLE_DEFAULTS.items():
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
    pass
