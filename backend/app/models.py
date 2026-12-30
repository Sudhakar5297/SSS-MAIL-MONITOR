from datetime import datetime, timezone
from uuid import uuid4

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import TypeDecorator

from .database import Base


class UTCDateTime(TypeDecorator):
    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, _dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def process_result_value(self, value, _dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


def new_id() -> str:
    return str(uuid4())


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Mailbox(Base):
    __tablename__ = "mailboxes"
    __table_args__ = (
        CheckConstraint("ack_sla_seconds > 0", name="ck_mailbox_positive_sla"),
        CheckConstraint(
            "supervisor_alert_seconds > 0 AND alert_repeat_seconds > 0",
            name="ck_mailbox_positive_alert",
        ),
        UniqueConstraint("email", name="uq_mailboxes_email"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    category: Mapped[str] = mapped_column(String(40), nullable=False)
    provider: Mapped[str] = mapped_column(String(40), nullable=False, default="microsoft365")
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    health_status: Mapped[str] = mapped_column(String(32), nullable=False, default="not_configured")
    last_successful_sync_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    ack_sla_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=900)
    supervisor_alert_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=600)
    alert_repeat_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=300)
    first_level_supervisor_email: Mapped[str | None] = mapped_column(String(254))
    higher_level_supervisor_email: Mapped[str | None] = mapped_column(String(254))
    alert_channel: Mapped[str] = mapped_column(String(24), nullable=False, default="mail")
    teams_webhook_url: Mapped[str | None] = mapped_column(String(1000))
    supervisor_alert_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_mailbox_escalation_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    deleted_by: Mapped[str | None] = mapped_column(String(200))
    deliveries: Mapped[list["Delivery"]] = relationship(back_populates="mailbox")
    grants: Mapped[list["MailboxGrant"]] = relationship(back_populates="mailbox")
    sync_cursors: Mapped[list["GraphSyncCursor"]] = relationship(back_populates="mailbox")


class GraphSyncCursor(Base):
    __tablename__ = "graph_sync_cursors"
    __table_args__ = (
        CheckConstraint("folder_id <> ''", name="ck_graph_sync_cursor_folder_id"),
        UniqueConstraint("mailbox_id", "folder_id", name="uq_graph_sync_cursor_mailbox_folder"),
        Index("ix_graph_sync_cursor_enabled", "enabled", "mailbox_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    mailbox_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.mailboxes.id", name="fk_graph_sync_cursors_mailbox_id"),
        nullable=False,
    )
    folder_id: Mapped[str] = mapped_column(String(512), nullable=False)
    folder_name: Mapped[str] = mapped_column(String(160), nullable=False)
    initial_sync_from: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    delta_link: Mapped[str | None] = mapped_column(Text())
    last_successful_sync_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    last_error: Mapped[str | None] = mapped_column(String(1000))
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    include_subfolders: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    mailbox: Mapped[Mailbox] = relationship(back_populates="sync_cursors")


class MailboxGrant(Base):
    __tablename__ = "mailbox_grants"
    __table_args__ = (
        CheckConstraint("principal_type IN ('user', 'group')", name="ck_mailbox_grant_principal_type"),
        CheckConstraint(
            "role IN ('engineer', 'supervisor', 'admin', 'management_tv')",
            name="ck_mailbox_grant_role",
        ),
        UniqueConstraint(
            "tenant_id",
            "principal_type",
            "principal_id",
            "mailbox_id",
            "role",
            name="uq_mailbox_grant_principal_scope_role",
        ),
        Index("ix_mailbox_grant_principal", "tenant_id", "principal_type", "principal_id", "enabled"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    tenant_id: Mapped[str] = mapped_column(String(36), nullable=False)
    principal_type: Mapped[str] = mapped_column(String(16), nullable=False)
    principal_id: Mapped[str] = mapped_column(String(36), nullable=False)
    mailbox_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.mailboxes.id", name="fk_mailbox_grants_mailbox_id"),
        nullable=False,
    )
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    can_view_mail: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    can_acknowledge: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    can_reopen: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    can_export: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    can_configure: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    deleted_by: Mapped[str | None] = mapped_column(String(200))

    mailbox: Mapped[Mailbox] = relationship(back_populates="grants")


class RbacPermission(Base):
    __tablename__ = "rbac_permissions"
    __table_args__ = (
        UniqueConstraint("key", name="uq_rbac_permission_key"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    feature: Mapped[str] = mapped_column(String(80), nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(String(1000), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class RbacRole(Base):
    __tablename__ = "rbac_roles"
    __table_args__ = (
        CheckConstraint(
            "hierarchy_level >= 0 AND hierarchy_level <= 100",
            name="ck_rbac_role_hierarchy_level",
        ),
        UniqueConstraint("key", name="uq_rbac_role_key"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str] = mapped_column(String(1000), nullable=False)
    is_system: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    hierarchy_level: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    deleted_by: Mapped[str | None] = mapped_column(String(200))


class RbacRolePermission(Base):
    __tablename__ = "rbac_role_permissions"
    __table_args__ = (
        UniqueConstraint("role_id", "permission_id", name="uq_rbac_role_permission"),
    )

    role_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.rbac_roles.id", name="fk_rbac_role_permission_role"),
        primary_key=True,
    )
    permission_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.rbac_permissions.id", name="fk_rbac_role_permission_permission"),
        primary_key=True,
    )


class RbacPrincipal(Base):
    __tablename__ = "rbac_principals"
    __table_args__ = (
        UniqueConstraint("tenant_id", "principal_id", name="uq_rbac_principal_tenant_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    tenant_id: Mapped[str] = mapped_column(String(36), nullable=False)
    principal_id: Mapped[str] = mapped_column(String(36), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    deleted_by: Mapped[str | None] = mapped_column(String(200))


class RbacUserRole(Base):
    __tablename__ = "rbac_user_roles"
    __table_args__ = (
        UniqueConstraint("principal_id", "role_id", name="uq_rbac_user_role"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    principal_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.rbac_principals.id", name="fk_rbac_user_role_principal"),
        nullable=False,
    )
    role_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.rbac_roles.id", name="fk_rbac_user_role_role"),
        nullable=False,
    )
    assigned_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    assigned_by: Mapped[str] = mapped_column(String(200), nullable=False)


class LocalUser(Base):
    __tablename__ = "local_users"
    __table_args__ = (
        UniqueConstraint("username", name="uq_local_user_username"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    username: Mapped[str] = mapped_column(String(128), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    password_salt: Mapped[str] = mapped_column(String(64), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    deleted_by: Mapped[str | None] = mapped_column(String(200))


class ApplicationSetting(Base):
    __tablename__ = "application_settings"
    __table_args__ = (
        UniqueConstraint("key", name="uq_application_setting_key"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    value: Mapped[dict] = mapped_column(JSON, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    updated_by: Mapped[str] = mapped_column(String(200), nullable=False)


class Delivery(Base):
    __tablename__ = "deliveries"
    __table_args__ = (
        UniqueConstraint("mailbox_id", "provider_message_id", name="uq_delivery_mailbox_provider_message"),
        Index("ix_delivery_mailbox_status_due", "mailbox_id", "status", "due_at"),
        Index("ix_delivery_received_id", "received_at", "id"),
        CheckConstraint(
            "status IN ('pending', 'acknowledged', 'excluded')",
            name="ck_delivery_status",
        ),
        CheckConstraint(
            "(status = 'acknowledged' AND acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL) "
            "OR (status != 'acknowledged' AND acknowledged_at IS NULL AND acknowledged_by IS NULL)",
            name="ck_delivery_ack_fields",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    mailbox_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.mailboxes.id", name="fk_deliveries_mailbox_id"),
        nullable=False,
    )
    provider_message_id: Mapped[str | None] = mapped_column(String(512))
    subject: Mapped[str] = mapped_column(String(998), nullable=False)
    sender_name: Mapped[str] = mapped_column(String(200), nullable=False)
    sender_address: Mapped[str] = mapped_column(String(254), nullable=False)
    to_recipients: Mapped[str | None] = mapped_column(String(2000))
    cc_recipients: Mapped[str | None] = mapped_column(String(2000))
    received_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    captured_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    due_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    alert_due_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    alert_repeat_seconds: Mapped[int | None] = mapped_column(Integer)
    is_read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    outlook_url: Mapped[str | None] = mapped_column(String(2048))
    folder_name: Mapped[str | None] = mapped_column(String(160))
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    acknowledged_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    acknowledged_by: Mapped[str | None] = mapped_column(String(200))
    claimed_by_id: Mapped[str | None] = mapped_column(String(200))
    claimed_by_name: Mapped[str | None] = mapped_column(String(200))
    claimed_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    reopen_cycle: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    deleted_by: Mapped[str | None] = mapped_column(String(200))

    mailbox: Mapped[Mailbox] = relationship(back_populates="deliveries")
    audit_events: Mapped[list["AuditEvent"]] = relationship(back_populates="delivery")
    alert_schedules: Mapped[list["AlertSchedule"]] = relationship(back_populates="delivery")


class AlertSchedule(Base):
    __tablename__ = "alert_schedules"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'retrying', 'dispatched', 'cancelled', 'failed')",
            name="ck_alert_schedule_status",
        ),
        CheckConstraint("attempts >= 0", name="ck_alert_schedule_attempts"),
        UniqueConstraint(
            "delivery_id",
            "reopen_cycle",
            "sequence",
            name="uq_alert_schedule_delivery_cycle_sequence",
        ),
        Index(
            "ix_alert_schedule_due",
            "status",
            "next_attempt_at",
            "due_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    delivery_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.deliveries.id", name="fk_alert_schedules_delivery_id"),
        nullable=False,
    )
    reopen_cycle: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    due_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    escalation_level: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    recipient: Mapped[str | None] = mapped_column(String(500))
    channel: Mapped[str] = mapped_column(String(24), nullable=False, default="mail")
    last_error: Mapped[str | None] = mapped_column(String(1000))
    provider_reference: Mapped[str | None] = mapped_column(String(512))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    dispatched_at: Mapped[datetime | None] = mapped_column(UTCDateTime())

    delivery: Mapped[Delivery] = relationship(back_populates="alert_schedules")


class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_occurred_id", "occurred_at", "id"),
        UniqueConstraint("idempotency_key", name="uq_audit_idempotency_key"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    actor_id: Mapped[str | None] = mapped_column(String(36))
    delivery_id: Mapped[str] = mapped_column(
        ForeignKey("mail_monitor.deliveries.id", name="fk_audit_events_delivery_id"),
        nullable=False,
    )
    actor: Mapped[str] = mapped_column(String(200), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    old_state: Mapped[str] = mapped_column(String(24), nullable=False)
    new_state: Mapped[str] = mapped_column(String(24), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    reason: Mapped[str | None] = mapped_column(String(2000))
    idempotency_key: Mapped[str | None] = mapped_column(String(128))
    event_data: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)

    delivery: Mapped[Delivery] = relationship(back_populates="audit_events")


class OutboxEvent(Base):
    __tablename__ = "outbox_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    event_type: Mapped[str] = mapped_column(String(100), nullable=False)
    aggregate_id: Mapped[str] = mapped_column(String(36), nullable=False)
    schema_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False, default=utc_now)
    dispatched_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
