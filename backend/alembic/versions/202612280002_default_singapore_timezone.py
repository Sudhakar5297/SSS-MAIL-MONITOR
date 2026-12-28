"""Set default reporting timezone to Asia/Singapore."""

import json

from alembic import op
import sqlalchemy as sa


revision = "202612280002"
down_revision = "202612280001"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    schema = "mail_monitor" if bind.dialect.name == "postgresql" else None
    prefix = f"{schema}." if schema else ""
    row = bind.execute(
        sa.text(f"SELECT id, value FROM {prefix}application_settings WHERE key = 'policy.reporting_timezone'")
    ).first()
    if row is not None:
        raw_val = row[1]
        parsed = json.loads(raw_val) if isinstance(raw_val, str) else raw_val
        if isinstance(parsed, dict) and parsed.get("value") == "UTC":
            updated = json.dumps({"type": "text", "value": "Asia/Singapore"})
            bind.execute(
                sa.text(f"UPDATE {prefix}application_settings SET value = :val WHERE id = :id"),
                {"val": updated, "id": row[0]},
            )


def downgrade():
    pass
