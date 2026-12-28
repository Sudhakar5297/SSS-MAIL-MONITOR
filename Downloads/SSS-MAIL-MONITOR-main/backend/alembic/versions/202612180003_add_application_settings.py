"""Add database-backed application settings."""

from datetime import datetime, timezone

from alembic import op
import sqlalchemy as sa


revision = "202612180003"
down_revision = "202612180002"
branch_labels = None
depends_on = None

DEFAULT_SETTINGS = {
    "connector.graph_application": {"type": "text", "value": "App-only confidential credential"},
    "connector.required_permission": {"type": "text", "value": "Mail.Read application permission"},
    "connector.exchange_rbac": {"type": "text", "value": "Approved mailbox scope only"},
    "policy.acknowledgement_minutes": {"type": "integer", "value": 5},
    "policy.supervisor_alert_minutes": {"type": "integer", "value": 10},
    "policy.repeat_minutes": {"type": "integer", "value": 5},
    "policy.reporting_timezone": {"type": "text", "value": "UTC"},
    "alerts.channel": {"type": "text", "value": "Teams or email"},
    "alerts.recipients": {"type": "text", "value": "Supervisor and on-call groups"},
    "alerts.retry_policy": {"type": "text", "value": "Durable attempts with backoff"},
    "retention.delivery_days": {"type": "integer", "value": 90},
    "retention.audit_days": {"type": "integer", "value": 365},
    "retention.technical_log_days": {"type": "integer", "value": 30},
    "backup.rpo_hours": {"type": "integer", "value": 24},
    "backup.rto_hours": {"type": "integer", "value": 4},
    "security.message_content": {"type": "text", "value": "Metadata only; no bodies or attachments"},
    "security.secret_storage": {"type": "text", "value": "Vault or managed identity; never in UI"},
    "security.outlook_actions": {"type": "text", "value": "Read-only links; no send or delete"},
    "security.tv_mode": {"type": "text", "value": "Aggregate-only restricted account"},
}


def upgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.create_table(
        "application_settings",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("key", sa.String(length=100), nullable=False),
        sa.Column("value", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_by", sa.String(length=200), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("key", name="uq_application_setting_key"),
        schema=schema,
    )
    table = sa.table(
        "application_settings",
        sa.column("id", sa.String()),
        sa.column("key", sa.String()),
        sa.column("value", sa.JSON()),
        sa.column("updated_at", sa.DateTime(timezone=True)),
        sa.column("updated_by", sa.String()),
        schema=schema,
    )
    now = datetime(2026, 12, 18, tzinfo=timezone.utc)
    op.bulk_insert(
        table,
        [
            {
                "id": f"50000000-0000-4000-8000-{index:012d}",
                "key": key,
                "value": setting,
                "updated_at": now,
                "updated_by": "migration",
            }
            for index, (key, setting) in enumerate(DEFAULT_SETTINGS.items(), start=1)
        ],
    )


def downgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.drop_table("application_settings", schema=schema)
