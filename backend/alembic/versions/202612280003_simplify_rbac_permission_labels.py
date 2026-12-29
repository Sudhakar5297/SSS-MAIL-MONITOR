"""Simplify RBAC permission labels and descriptions to plain English."""

from alembic import op
import sqlalchemy as sa


revision = "202612280003"
down_revision = "202612280002"
branch_labels = None
depends_on = None


PLAIN_LABELS = {
    "dashboard.view": ("Dashboard", "View Dashboard", "Open and view the operations dashboard."),
    "dashboard.aggregate": ("Dashboard", "View Summary Only", "View overall counts without reading individual emails."),
    "mailboxes.view": ("Mailbox View", "View Mailboxes", "View assigned mailboxes and incoming email metadata."),
    "mailboxes.configure": ("Mailbox View", "Configure Mailboxes", "Manage mailbox settings and SLA thresholds."),
    "mailboxes.create": ("Mailbox View", "Add Mailboxes", "Connect and onboard new monitored mailboxes."),
    "mailboxes.edit": ("Mailbox View", "Edit Mailboxes", "Edit mailbox name, category, SLA, and assigned users."),
    "mailboxes.delete": ("Mailbox View", "Delete Mailboxes", "Soft delete mailboxes (moves to deleted items)."),
    "mailboxes.permanent_delete": ("Mailbox View", "Permanently Delete Mailboxes", "Permanently remove mailboxes and their data."),
    "deliveries.view": ("Emails", "View Emails", "View incoming email subjects, senders, and SLA status."),
    "deliveries.acknowledge": ("Emails", "Acknowledge Emails", "Mark pending emails as acknowledged."),
    "deliveries.reopen": ("Emails", "Reopen Emails", "Reopen acknowledged emails with a reason."),
    "history.view": ("History & Audit", "View History & Audit", "View email acknowledgement and reopen history."),
    "history.export": ("History & Audit", "Export History CSV", "Download audit history as a CSV file."),
    "connector.view": ("Mailbox Connector", "View Mailbox Connector", "View Graph credentials and connected mailboxes."),
    "connector.configure": ("Mailbox Connector", "Manage Mailbox Connector", "Save Graph credentials and manage mailbox connections."),
    "connector.test": ("Mailbox Connector", "Test Mailbox Connection", "Test Microsoft 365 Graph connection for a mailbox."),
    "settings.view": ("Admin Settings", "View Admin Settings", "Open Admin Settings and view configuration."),
    "settings.configure": ("Admin Settings", "Edit Admin Settings", "Change application settings and timezone."),
    "rbac.manage": ("Admin Settings", "Manage Roles & Permissions", "Create and edit roles, permissions, and user access."),
    "users.view": ("Users", "View Users", "View the list of users and their allotted mailboxes."),
    "users.create": ("Users", "Create Users", "Create new user accounts."),
    "users.edit": ("Users", "Edit Users", "Edit user details, passwords, roles, and status."),
    "users.delete": ("Users", "Delete Users", "Soft delete user accounts."),
    "users.permanent_delete": ("Users", "Permanently Delete Users", "Permanently remove user accounts."),
    "roles.view": ("Roles", "View Roles", "View roles and their assigned permissions."),
    "roles.create": ("Roles", "Create Roles", "Create new custom roles."),
    "roles.edit": ("Roles", "Edit Roles", "Edit role names, descriptions, and permissions."),
    "roles.delete": ("Roles", "Delete Roles", "Soft delete custom roles."),
    "roles.permanent_delete": ("Roles", "Permanently Delete Roles", "Permanently remove custom roles."),
    "grants.view": ("Mailbox Access", "View Mailbox Access", "View which users are assigned to each mailbox."),
    "grants.create": ("Mailbox Access", "Assign Mailbox Access", "Assign users to monitor specific mailboxes."),
    "grants.edit": ("Mailbox Access", "Edit Mailbox Access", "Change a user's access level on a mailbox."),
    "grants.delete": ("Mailbox Access", "Remove Mailbox Access", "Soft delete a user's mailbox access."),
    "grants.permanent_delete": ("Mailbox Access", "Permanently Delete Mailbox Access", "Permanently remove a user's mailbox access."),
    "tv.view": ("TV Display", "View TV Display", "Open the read-only TV wallboard view."),
}


def upgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    prefix = f"{schema}." if schema else ""
    for key, (feature, name, description) in PLAIN_LABELS.items():
        bind.execute(
            sa.text(
                f"UPDATE {prefix}rbac_permissions "
                "SET feature = :feature, name = :name, description = :description "
                "WHERE key = :key"
            ),
            {"key": key, "feature": feature, "name": name, "description": description},
        )


def downgrade():
    pass
