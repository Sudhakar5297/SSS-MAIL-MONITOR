"""Add durable acknowledgement escalation schedules."""

from alembic import op
import sqlalchemy as sa


revision = "202612180001"
down_revision = "202612170003"
branch_labels = None
depends_on = None


def upgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    mailbox_ref = f"{schema}.mailboxes.id" if schema else "mailboxes.id"
    delivery_ref = f"{schema}.deliveries.id" if schema else "deliveries.id"

    op.add_column(
        "mailboxes",
        sa.Column("supervisor_alert_seconds", sa.Integer(), nullable=False, server_default="600"),
        schema=schema,
    )
    op.add_column(
        "mailboxes",
        sa.Column("alert_repeat_seconds", sa.Integer(), nullable=False, server_default="300"),
        schema=schema,
    )
    op.add_column(
        "deliveries",
        sa.Column("alert_due_at", sa.DateTime(timezone=True), nullable=True),
        schema=schema,
    )
    op.add_column(
        "deliveries",
        sa.Column("alert_repeat_seconds", sa.Integer(), nullable=True),
        schema=schema,
    )
    if schema:
        op.create_check_constraint(
            "ck_mailbox_positive_alert",
            "mailboxes",
            "supervisor_alert_seconds > 0 AND alert_repeat_seconds > 0",
            schema=schema,
        )
    else:
        with op.batch_alter_table("mailboxes") as batch_op:
            batch_op.create_check_constraint(
                "ck_mailbox_positive_alert",
                "supervisor_alert_seconds > 0 AND alert_repeat_seconds > 0",
            )
    op.create_table(
        "alert_schedules",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("delivery_id", sa.String(length=36), nullable=False),
        sa.Column("reopen_cycle", sa.Integer(), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_error", sa.String(length=1000), nullable=True),
        sa.Column("provider_reference", sa.String(length=512), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("dispatched_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status IN ('pending', 'retrying', 'dispatched', 'cancelled', 'failed')",
            name="ck_alert_schedule_status",
        ),
        sa.CheckConstraint("attempts >= 0", name="ck_alert_schedule_attempts"),
        sa.ForeignKeyConstraint(
            ["delivery_id"], [delivery_ref], name="fk_alert_schedules_delivery_id"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "delivery_id",
            "reopen_cycle",
            "sequence",
            name="uq_alert_schedule_delivery_cycle_sequence",
        ),
        schema=schema,
    )
    op.create_index(
        "ix_alert_schedule_due",
        "alert_schedules",
        ["status", "next_attempt_at", "due_at"],
        schema=schema,
    )

    op.execute(
        f"UPDATE {schema + '.' if schema else ''}deliveries "
        "SET alert_repeat_seconds = 300 "
        "WHERE alert_repeat_seconds IS NULL"
    )
    if schema:
        op.execute(
            "UPDATE mail_monitor.deliveries "
            "SET alert_due_at = received_at + INTERVAL '600 seconds' "
            "WHERE alert_due_at IS NULL"
        )
    else:
        op.execute(
            "UPDATE deliveries "
            "SET alert_due_at = datetime(received_at, '+600 seconds') "
            "WHERE alert_due_at IS NULL"
        )


def downgrade():
    schema = "mail_monitor" if op.get_bind().dialect.name == "postgresql" else None
    op.drop_index("ix_alert_schedule_due", table_name="alert_schedules", schema=schema)
    op.drop_table("alert_schedules", schema=schema)
    if schema:
        op.drop_constraint("ck_mailbox_positive_alert", "mailboxes", schema=schema)
    else:
        with op.batch_alter_table("mailboxes") as batch_op:
            batch_op.drop_constraint("ck_mailbox_positive_alert", type_="check")
    op.drop_column("deliveries", "alert_repeat_seconds", schema=schema)
    op.drop_column("deliveries", "alert_due_at", schema=schema)
    op.drop_column("mailboxes", "alert_repeat_seconds", schema=schema)
    op.drop_column("mailboxes", "supervisor_alert_seconds", schema=schema)
