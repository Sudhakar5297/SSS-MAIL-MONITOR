import base64
import binascii
from contextlib import asynccontextmanager
from datetime import datetime, time, timedelta, timezone
import json
import os
from pathlib import Path
import threading
from typing import Annotated
from uuid import NAMESPACE_URL, uuid4, uuid5
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from dotenv import dotenv_values
from sqlalchemy import and_, case, delete, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from .authorization import (
    ApplicationAccess,
    MailboxAccess,
    resolve_application_access,
    resolve_effective_mailbox_access,
    resolve_mailbox_access,
)
from .auth import (
    LOCAL_TENANT_ID,
    audit_actor,
    get_auth_mode,
    get_entra_settings,
    get_direct_auth_settings,
    get_current_user,
    hash_local_password,
    is_direct_auth_enabled,
    is_entra_auth_enabled,
    issue_local_access_token_for_identity,
    verify_local_password,
)
from .database import Base, engine, get_db
from .models import (
    AlertSchedule,
    ApplicationSetting,
    AuditEvent,
    Delivery,
    GraphSyncCursor,
    LocalUser,
    Mailbox,
    MailboxGrant,
    RbacPermission,
    RbacPrincipal,
    RbacRole,
    RbacRolePermission,
    RbacUserRole,
    utc_now,
)
from .schemas import (
    AcknowledgeRequest,
    ApplicationSettingsRequest,
    BulkDeliveryActionRequest,
    ConnectorCredentialsRequest,
    ConnectorMailboxRequest,
    ConnectorMailboxUpdateRequest,
    ConnectorTestRequest,
    LocalLoginRequest,
    LocalUserCreateRequest,
    LocalUserUpdateRequest,
    DirectBootstrapRequest,
    MailboxGrantCreateRequest,
    MailboxGrantUpdateRequest,
    PrincipalCreateRequest,
    PrincipalRoleRequest,
    PrincipalRolesUpdateRequest,
    PrincipalUpdateRequest,
    ReopenRequest,
    DeliveryReplyRequest,
    DeliveryTicketRequest,
    RoleCreateRequest,
    RolePermissionRequest,
    RoleUpdateRequest,
    SmtpSettingsRequest,
    SmtpTestRequest,
)
from .alerts_engine import SmtpSettings, send_smtp_email
from .graph_sync import GraphClient, GraphSettings, GraphSyncError, discover_subfolder_cursors, reconcile_mailbox_deliveries, run_worker, sync_folder
from .workflow import WorkflowError, acknowledge_delivery, reopen_delivery


APP_ENV = os.getenv("APP_ENV", "development").lower()
try:
    REPORT_TIMEZONE = ZoneInfo(os.getenv("REPORT_TIMEZONE", "Asia/Singapore"))

    APPLICATION_SETTING_TYPES = {
        "connector.graph_application": ("text", 1, 1000),
        "connector.required_permission": ("text", 1, 1000),
        "connector.exchange_rbac": ("text", 1, 1000),
        "policy.acknowledgement_minutes": ("integer", 1, 1440),
        "policy.supervisor_alert_minutes": ("integer", 1, 1440),
        "policy.repeat_minutes": ("integer", 1, 1440),
        "policy.reporting_timezone": ("text", 1, 100),
        "alerts.channel": ("text", 1, 100),
        "alerts.recipients": ("text", 1, 1000),
        "alerts.retry_policy": ("text", 1, 1000),
        "retention.delivery_days": ("integer", 1, 3650),
        "retention.audit_days": ("integer", 1, 3650),
        "retention.technical_log_days": ("integer", 1, 3650),
        "backup.rpo_hours": ("integer", 1, 8760),
        "backup.rto_hours": ("integer", 1, 8760),
        "security.message_content": ("text", 1, 1000),
        "security.secret_storage": ("text", 1, 1000),
        "security.outlook_actions": ("text", 1, 1000),
        "security.tv_mode": ("text", 1, 1000),
    }

    WORKER_ENV_PATH = Path(__file__).resolve().parents[1] / ".env.worker"


    def _worker_environment() -> dict[str, str]:
        values = dotenv_values(WORKER_ENV_PATH)
        return {
            key: str(value)
            for key, value in values.items()
            if value is not None
        }


    def _write_worker_environment(values: dict[str, str]) -> None:
        existing = _worker_environment()
        existing.update(values)
        database_url = existing.get("DATABASE_URL") or os.getenv("DATABASE_URL")
        if database_url:
            existing["DATABASE_URL"] = database_url
        lines = [
            f"{key}={json.dumps(value)}"
            for key, value in sorted(existing.items())
        ]
        WORKER_ENV_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")


    def _graph_settings_from_worker() -> GraphSettings:
        values = _worker_environment()
        tenant_id = values.get("GRAPH_TENANT_ID", "").strip()
        client_id = values.get("GRAPH_CLIENT_ID", "").strip()
        client_secret = values.get("GRAPH_CLIENT_SECRET", "")
        interval = values.get("GRAPH_POLL_INTERVAL_SECONDS", "60")
        try:
            interval_seconds = int(interval)
        except ValueError as error:
            raise WorkflowError(
                422,
                "connector_not_configured",
                "The worker polling interval is invalid.",
            ) from error
        if not tenant_id or not client_id or not client_secret:
            raise WorkflowError(
                422,
                "connector_not_configured",
                "Configure the Graph tenant ID, client ID, and client secret first.",
            )
        return GraphSettings(tenant_id, client_id, client_secret, interval_seconds)
except ZoneInfoNotFoundError as error:
    raise RuntimeError("REPORT_TIMEZONE must be a valid IANA timezone.") from error


def _try_graph_settings_from_worker() -> GraphSettings | None:
    try:
        return _graph_settings_from_worker()
    except WorkflowError:
        return None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    mode = get_auth_mode()
    if is_entra_auth_enabled(mode):
        get_entra_settings()
    if is_direct_auth_enabled(mode):
        get_direct_auth_settings()
    if APP_ENV == "production":
        raise RuntimeError(
            "Production startup is disabled until Microsoft Graph ingestion, mailbox authorization, "
            "and operational controls are configured."
        )
    stop_event: threading.Event | None = None
    worker_thread: threading.Thread | None = None
    auto_start_worker = os.getenv("GRAPH_AUTO_START_WORKER", "true").strip().lower() not in {
        "0",
        "false",
        "no",
    }
    if engine.dialect.name == "postgresql":
        Base.metadata.create_all(engine)
        with engine.begin() as conn:
            for ddl in (
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.graph_sync_cursors ADD COLUMN IF NOT EXISTS include_subfolders BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE IF EXISTS mail_monitor.rbac_roles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
                "ALTER TABLE IF EXISTS mail_monitor.rbac_roles ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.rbac_principals ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
                "ALTER TABLE IF EXISTS mail_monitor.rbac_principals ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.rbac_principal_roles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
                "ALTER TABLE IF EXISTS mail_monitor.rbac_principal_roles ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.mailbox_grants ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
                "ALTER TABLE IF EXISTS mail_monitor.mailbox_grants ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS folder_name VARCHAR(160)",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS to_recipients VARCHAR(2000)",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS cc_recipients VARCHAR(2000)",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS claimed_by_id VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS claimed_by_name VARCHAR(200)",
                "ALTER TABLE IF EXISTS mail_monitor.deliveries ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ",
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS first_level_supervisor_email VARCHAR(254)",
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS higher_level_supervisor_email VARCHAR(254)",
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS alert_channel VARCHAR(24) NOT NULL DEFAULT 'mail'",
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS teams_webhook_url VARCHAR(1000)",
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS supervisor_alert_count INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE IF EXISTS mail_monitor.mailboxes ADD COLUMN IF NOT EXISTS last_mailbox_escalation_count INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE IF EXISTS mail_monitor.alert_schedules ADD COLUMN IF NOT EXISTS escalation_level INTEGER NOT NULL DEFAULT 1",
                "ALTER TABLE IF EXISTS mail_monitor.alert_schedules ADD COLUMN IF NOT EXISTS recipient VARCHAR(500)",
                "ALTER TABLE IF EXISTS mail_monitor.alert_schedules ADD COLUMN IF NOT EXISTS channel VARCHAR(24) NOT NULL DEFAULT 'mail'",
            ):
                conn.execute(text(ddl))
    if auto_start_worker and engine.dialect.name == "postgresql":
        stop_event = threading.Event()
        worker_thread = threading.Thread(
            target=run_worker,
            kwargs={
                "stop_event": stop_event,
                "raise_on_lock_conflict": False,
                "settings_loader": _try_graph_settings_from_worker,
            },
            name="graph-sync-worker",
            daemon=True,
        )
        worker_thread.start()
    try:
        yield
    finally:
        if stop_event is not None:
            stop_event.set()
        if worker_thread is not None:
            worker_thread.join(timeout=5)


app = FastAPI(
    title="SYSNET ONE Mail Monitor API",
    version="0.1.0",
    description="Mail-monitor API. Live mailbox and Entra integrations must be configured before use.",
    lifespan=lifespan,
)

_cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]
if _cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )


@app.exception_handler(WorkflowError)
async def workflow_error_handler(_request: Request, error: WorkflowError):
    return JSONResponse(
        status_code=error.status_code,
        content={"error": {"code": error.code, "message": error.message}},
    )


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _mailbox_data(
    session: Session,
    mailbox: Mailbox,
    now: datetime,
    report_timezone: ZoneInfo,
) -> dict:
    day_start = datetime.combine(
        now.astimezone(report_timezone).date(),
        time.min,
        report_timezone,
    ).astimezone(timezone.utc)
    day_end = day_start + timedelta(days=1)
    pending_cutoff = now - timedelta(minutes=10)
    overdue_cutoff = now - timedelta(minutes=20)

    counts = session.execute(
        select(
            func.count(
                case((and_(Delivery.status == "pending", Delivery.received_at <= pending_cutoff, Delivery.received_at > overdue_cutoff), 1))
            ).label("pending_count"),
            func.count(
                case((and_(Delivery.status == "pending", Delivery.received_at <= overdue_cutoff), 1))
            ).label("overdue_count"),
            func.min(
                case((Delivery.status == "pending", Delivery.received_at))
            ).label("oldest_pending"),
            func.count(
                case((
                    and_(
                        Delivery.status != "excluded",
                        Delivery.received_at >= day_start,
                        Delivery.received_at < day_end,
                    ),
                    1,
                ))
            ).label("received_today"),
        ).where(Delivery.mailbox_id == mailbox.id, Delivery.deleted_at.is_(None))
    ).one()

    sync_errors = session.scalars(
        select(GraphSyncCursor.last_error).where(
            GraphSyncCursor.mailbox_id == mailbox.id,
            GraphSyncCursor.enabled.is_(True),
            GraphSyncCursor.last_error.is_not(None),
        )
    ).all()
    return {
        "id": mailbox.id,
        "name": mailbox.name,
        "email": mailbox.email,
        "category": mailbox.category,
        "provider": mailbox.provider,
        "enabled": mailbox.enabled,
        "healthStatus": mailbox.health_status,
        "lastSuccessfulSyncAt": _iso(mailbox.last_successful_sync_at),
        "syncError": sync_errors[0] if sync_errors else None,
        "ackSlaSeconds": mailbox.ack_sla_seconds,
        "pendingCount": counts.pending_count or 0,
        "overdueCount": counts.overdue_count or 0,
        "oldestPendingAt": _iso(counts.oldest_pending),
        "receivedToday": counts.received_today or 0,
    }


def _delivery_data(delivery: Delivery, mailbox: Mailbox, now: datetime) -> dict:
    received_at = delivery.received_at.replace(tzinfo=timezone.utc) if delivery.received_at.tzinfo is None else delivery.received_at
    due_at = delivery.due_at.replace(tzinfo=timezone.utc) if delivery.due_at.tzinfo is None else delivery.due_at
    acknowledged_at = (
        delivery.acknowledged_at.replace(tzinfo=timezone.utc)
        if delivery.acknowledged_at is not None and delivery.acknowledged_at.tzinfo is None
        else delivery.acknowledged_at
    )
    pending_cutoff = now - timedelta(minutes=10)
    overdue_cutoff = now - timedelta(minutes=20)
    is_pending_state = delivery.status == "pending" and received_at <= pending_cutoff and received_at > overdue_cutoff
    is_overdue = delivery.status == "pending" and received_at <= overdue_cutoff
    breached = (
        acknowledged_at >= (received_at + timedelta(minutes=20))
        if delivery.status == "acknowledged" and acknowledged_at is not None
        else is_overdue
    )
    return {
        "id": delivery.id,
        "mailboxId": delivery.mailbox_id,
        "mailboxName": mailbox.name,
        "mailboxEmail": mailbox.email,
        "mailboxCategory": mailbox.category,
        "folderName": delivery.folder_name or "Inbox",
        "subject": delivery.subject,
        "senderName": delivery.sender_name,
        "senderAddress": delivery.sender_address,
        "toRecipients": delivery.to_recipients or "",
        "ccRecipients": delivery.cc_recipients or "",
        "receivedAt": _iso(received_at),
        "capturedAt": _iso(delivery.captured_at),
        "dueAt": _iso(due_at),
        "isRead": delivery.is_read,
        "outlookUrl": delivery.outlook_url,
        "status": delivery.status,
        "isPending": is_pending_state,
        "isOverdue": is_overdue,
        "breached": breached,
        "acknowledgedAt": _iso(delivery.acknowledged_at),
        "acknowledgedBy": delivery.acknowledged_by,
        "claimedById": delivery.claimed_by_id,
        "claimedByName": delivery.claimed_by_name,
        "claimedAt": _iso(delivery.claimed_at),
        "version": delivery.version,
        "reopenCycle": delivery.reopen_cycle,
    }


def _cursor_encode(payload: dict) -> str:
    raw = json.dumps(payload, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _cursor_decode(value: str) -> dict:
    try:
        padded = value + "=" * (-len(value) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode()))
        if not isinstance(payload, dict) or not {"snapshotAt", "receivedAt", "id", "group"} <= payload.keys():
            raise ValueError("cursor fields are missing")
        snapshot_at = datetime.fromisoformat(payload["snapshotAt"].replace("Z", "+00:00"))
        received_at = datetime.fromisoformat(payload["receivedAt"].replace("Z", "+00:00"))
        if payload["group"] not in (0, 1, None) or not isinstance(payload["id"], str):
            raise ValueError("cursor fields are invalid")
        return {**payload, "snapshotAt": snapshot_at, "receivedAt": received_at}
    except (ValueError, KeyError, TypeError, json.JSONDecodeError, binascii.Error) as error:
        raise WorkflowError(422, "invalid_cursor", "The pagination cursor is invalid.") from error


def _require_mailbox_scope(scope: MailboxAccess) -> set[str]:
    if not scope.view_ids:
        raise WorkflowError(403, "mailbox_scope_required", "No mailbox view grants are assigned to this account.")
    return scope.view_ids


def _source_mode(session: Session, mailbox_ids: set[str], connected_count: int) -> str:
    if not mailbox_ids:
        return "unconfigured"
    configured_count = session.scalar(
        select(func.count()).select_from(GraphSyncCursor).join(
            Mailbox, GraphSyncCursor.mailbox_id == Mailbox.id
        ).where(
            GraphSyncCursor.mailbox_id.in_(mailbox_ids),
            GraphSyncCursor.enabled.is_(True),
            Mailbox.enabled.is_(True),
        )
    )
    if not configured_count:
        return "unconfigured"
    return "live" if connected_count else "degraded"


def _require_delivery_grant(
    session: Session,
    delivery_id: str,
    mailbox_ids: set[str],
    permission_ids: set[str],
) -> Delivery:
    delivery = session.get(Delivery, delivery_id)
    if delivery is None or delivery.deleted_at is not None or delivery.mailbox_id not in mailbox_ids or delivery.mailbox_id not in permission_ids:
        raise WorkflowError(404, "delivery_not_found", "Delivery not found.")
    return delivery


def _require_application_permission(
    session: Session,
    user: dict,
    permission_key: str,
) -> ApplicationAccess:
    access = resolve_application_access(session, user)
    if not access.can(permission_key):
        raise WorkflowError(403, "permission_denied", "The account does not have this application permission.")
    return access


def _require_role_control(
    session: Session,
    user: dict,
    target_role: RbacRole,
) -> ApplicationAccess:
    access = resolve_application_access(session, user)
    if not access.can_manage_role(target_role.hierarchy_level):
        raise WorkflowError(
            403,
            "role_control_denied",
            "The account cannot control this role.",
        )
    return access


def _application_settings(session: Session) -> dict[str, dict]:
    rows = session.scalars(select(ApplicationSetting).order_by(ApplicationSetting.key)).all()
    settings = {}
    for row in rows:
        value = row.value
        if not isinstance(value, dict) or "type" not in value or "value" not in value:
            raise RuntimeError(f"Application setting {row.key} has an invalid stored value.")
        settings[row.key] = value
    return settings


def _report_timezone(session: Session) -> ZoneInfo:
    setting = _application_settings(session).get("policy.reporting_timezone")
    value = setting["value"] if setting else str(REPORT_TIMEZONE)
    try:
        return ZoneInfo(str(value))
    except (ZoneInfoNotFoundError, TypeError) as error:
        raise RuntimeError("policy.reporting_timezone contains an invalid IANA timezone.") from error


@app.get("/api/v1/health/live")
def live_health():
    return {"status": "live"}


@app.get("/api/v1/health/ready")
def ready_health(session: Annotated[Session, Depends(get_db)]):
    session.execute(text("SELECT 1"))
    configured = session.scalar(
        select(func.count()).select_from(GraphSyncCursor).join(
            Mailbox, GraphSyncCursor.mailbox_id == Mailbox.id
        ).where(
            GraphSyncCursor.enabled.is_(True),
            Mailbox.enabled.is_(True),
        )
    )
    healthy = session.scalar(
        select(func.count()).select_from(Mailbox).where(
            Mailbox.enabled.is_(True),
            Mailbox.health_status == "healthy",
        )
    )
    source_mode = "live" if healthy else "degraded" if configured else "unconfigured"
    return {"status": "ready", "sourceMode": source_mode}


@app.post("/api/v1/auth/direct/login")
def local_login(
    body: LocalLoginRequest,
    session: Annotated[Session, Depends(get_db)],
):
    if not is_direct_auth_enabled():
        raise WorkflowError(404, "direct_auth_unavailable", "Direct sign-in is not enabled.")
    identifier = body.username.strip().casefold()
    local_user = session.scalar(
        select(LocalUser).where(
            LocalUser.username == identifier,
            LocalUser.deleted_at.is_(None),
        )
    )
    if local_user is None:
        matching_principal = session.scalar(
            select(RbacPrincipal).where(
                RbacPrincipal.tenant_id == LOCAL_TENANT_ID,
                func.lower(RbacPrincipal.email) == identifier,
                RbacPrincipal.deleted_at.is_(None),
            )
        )
        if matching_principal is not None:
            local_user = session.scalar(
                select(LocalUser).where(
                    LocalUser.id == matching_principal.principal_id,
                    LocalUser.deleted_at.is_(None),
                )
            )
    if local_user is None:
        raise WorkflowError(401, "invalid_credentials", "Invalid username or password.")
    if not local_user.enabled:
        raise WorkflowError(403, "account_disabled", "This account is disabled.")
    if not verify_local_password(
        body.password,
        local_user.password_salt,
        local_user.password_hash,
    ):
        raise WorkflowError(401, "invalid_credentials", "Invalid username or password.")
    return issue_local_access_token_for_identity(
        local_user.username,
        local_user.display_name,
        local_user.id,
    )


def _create_direct_user_record(
    session: Session,
    username: str,
    password: str,
    display_name: str,
    role: RbacRole,
    assigned_by: str,
) -> LocalUser:
    clean_username = username.strip().casefold()
    if session.scalar(select(LocalUser).where(LocalUser.username == clean_username)):
        raise WorkflowError(409, "username_exists", "This username already exists.")
    user_id = str(uuid5(NAMESPACE_URL, f"sysnet-mail-monitor-local:{clean_username}"))
    salt, password_hash = hash_local_password(password)
    local_user = LocalUser(
        id=user_id,
        username=clean_username,
        display_name=display_name.strip(),
        password_salt=salt,
        password_hash=password_hash,
        enabled=True,
    )
    principal = session.scalar(
        select(RbacPrincipal).where(
            RbacPrincipal.tenant_id == LOCAL_TENANT_ID,
            RbacPrincipal.principal_id == user_id,
        )
    )
    session.add(local_user)
    if principal is None:
        principal = RbacPrincipal(
            tenant_id=LOCAL_TENANT_ID,
            principal_id=user_id,
            display_name=display_name.strip(),
            email=clean_username,
            enabled=True,
        )
        session.add(principal)
    else:
        principal.display_name = display_name.strip()
        principal.email = clean_username
        principal.enabled = True
    try:
        session.flush()
        existing_role = session.scalar(
            select(RbacUserRole).where(
                RbacUserRole.principal_id == principal.id,
                RbacUserRole.role_id == role.id,
            )
        )
        if existing_role is None:
            session.add(RbacUserRole(
                principal_id=principal.id,
                role_id=role.id,
                assigned_by=assigned_by,
            ))
        session.commit()
    except IntegrityError as error:
        session.rollback()
        raise WorkflowError(409, "username_exists", "This username already exists.") from error
    session.refresh(local_user)
    return local_user


@app.get("/api/v1/auth/direct/bootstrap-status")
def direct_bootstrap_status(session: Annotated[Session, Depends(get_db)]):
    count = session.scalar(select(func.count()).select_from(LocalUser))
    return {"hasUsers": bool(count)}


@app.post("/api/v1/auth/direct/bootstrap")
def bootstrap_direct_user(
    body: DirectBootstrapRequest,
    session: Annotated[Session, Depends(get_db)],
):
    if not is_direct_auth_enabled():
        raise WorkflowError(404, "direct_auth_unavailable", "Direct sign-in is not enabled.")
    if session.scalar(select(func.count()).select_from(LocalUser)):
        raise WorkflowError(409, "bootstrap_complete", "A direct user already exists.")
    role = session.scalar(
        select(RbacRole).where(
            RbacRole.key == "super_administrator",
            RbacRole.enabled.is_(True),
        )
    )
    if role is None:
        raise WorkflowError(500, "super_role_missing", "The Super Administrator role is missing.")
    local_user = _create_direct_user_record(
        session,
        body.username,
        body.password,
        body.displayName,
        role,
        "bootstrap",
    )
    return issue_local_access_token_for_identity(
        local_user.username,
        local_user.display_name,
        local_user.id,
    )


@app.post("/api/v1/auth/direct/users")
def create_local_user(
    body: LocalUserCreateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = resolve_application_access(session, user)
    if not access.can("rbac.manage"):
        raise WorkflowError(403, "permission_denied", "The account cannot create users.")
    role = session.get(RbacRole, body.roleId)
    if role is None or not role.enabled:
        raise WorkflowError(404, "role_not_found", "The requested role was not found.")
    if not access.can_manage_role(role.hierarchy_level):
        raise WorkflowError(
            403,
            "role_control_denied",
            "The account cannot assign this role.",
        )

    local_user = _create_direct_user_record(
        session,
        body.username,
        body.password,
        body.displayName,
        role,
        audit_actor(user),
    )
    return {
        "id": local_user.id,
        "username": local_user.username,
        "displayName": local_user.display_name,
        "roleId": role.id,
    }


def _require_permanent_delete_access(session: Session, user: dict) -> ApplicationAccess:
    access = resolve_application_access(session, user)
    if not access.is_admin_or_super:
        raise WorkflowError(
            403,
            "permanent_delete_denied",
            "Permanent delete is only allowed for Administrator and Super Administrator.",
        )
    return access


@app.get("/api/v1/auth/direct/users")
def list_local_users(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    include_deleted: Annotated[bool, Query()] = False,
):
    access = _require_application_permission(session, user, "rbac.manage")
    show_deleted = include_deleted and access.is_admin_or_super
    query = select(LocalUser).order_by(LocalUser.display_name)
    if not show_deleted:
        query = query.where(LocalUser.deleted_at.is_(None))
    local_users = session.scalars(query).all()
    principals = session.scalars(
        select(RbacPrincipal).where(
            RbacPrincipal.tenant_id == LOCAL_TENANT_ID,
            RbacPrincipal.principal_id.in_([item.id for item in local_users]),
        )
    ).all() if local_users else []
    principal_by_identity = {
        principal.principal_id: principal.id
        for principal in principals
    }
    assignments = session.scalars(
        select(RbacUserRole).where(
            RbacUserRole.principal_id.in_(principal_by_identity.values())
        )
    ).all() if principal_by_identity else []
    roles_by_principal = {}
    for assignment in assignments:
        roles_by_principal.setdefault(assignment.principal_id, []).append(assignment.role_id)

    user_ids = [item.id for item in local_users]
    grants = session.scalars(
        select(MailboxGrant)
        .options(joinedload(MailboxGrant.mailbox))
        .where(
            MailboxGrant.tenant_id == LOCAL_TENANT_ID,
            MailboxGrant.principal_type == "user",
            MailboxGrant.principal_id.in_(user_ids),
            MailboxGrant.deleted_at.is_(None),
            MailboxGrant.enabled.is_(True),
        )
    ).all() if user_ids else []
    mailboxes_by_user: dict[str, list[dict[str, str]]] = {}
    for grant in grants:
        if grant.mailbox and grant.mailbox.deleted_at is None:
            mailboxes_by_user.setdefault(grant.principal_id, []).append({
                "id": grant.mailbox.id,
                "name": grant.mailbox.name,
                "email": grant.mailbox.email,
                "role": grant.role,
            })

    return {
        "isAdminOrSuper": access.is_admin_or_super,
        "users": [
            {
                "id": item.id,
                "username": item.username,
                "displayName": item.display_name,
                "enabled": item.enabled,
                "deletedAt": _iso(item.deleted_at),
                "deletedBy": item.deleted_by,
                "roleIds": roles_by_principal.get(
                    principal_by_identity.get(item.id),
                    [],
                ),
                "allottedMailboxes": mailboxes_by_user.get(item.id, []),
            }
            for item in local_users
        ],
    }


@app.patch("/api/v1/auth/direct/users/{user_id}")
def update_local_user(
    user_id: str,
    body: LocalUserUpdateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = _require_application_permission(session, user, "rbac.manage")
    local_user = session.get(LocalUser, user_id)
    if local_user is None or local_user.deleted_at is not None:
        raise WorkflowError(404, "user_not_found", "User not found.")

    principal = session.scalar(
        select(RbacPrincipal).where(
            RbacPrincipal.tenant_id == LOCAL_TENANT_ID,
            RbacPrincipal.principal_id == local_user.id,
        )
    )
    if body.displayName is not None:
        clean_name = body.displayName.strip()
        local_user.display_name = clean_name
        if principal is not None:
            principal.display_name = clean_name
    if body.password is not None:
        salt, password_hash = hash_local_password(body.password)
        local_user.password_salt = salt
        local_user.password_hash = password_hash
    if body.enabled is not None:
        local_user.enabled = body.enabled
        if principal is not None:
            principal.enabled = body.enabled
    if body.roleId is not None and principal is not None:
        role = session.get(RbacRole, body.roleId)
        if role is None or not role.enabled or role.deleted_at is not None:
            raise WorkflowError(404, "role_not_found", "The requested role was not found.")
        if not access.can_manage_role(role.hierarchy_level):
            raise WorkflowError(403, "role_control_denied", "The account cannot assign this role.")
        existing_assignments = session.scalars(
            select(RbacUserRole).where(RbacUserRole.principal_id == principal.id)
        ).all()
        for existing in existing_assignments:
            existing_role = session.get(RbacRole, existing.role_id)
            if existing_role and not access.can_manage_role(existing_role.hierarchy_level):
                raise WorkflowError(403, "role_control_denied", "The account cannot modify this user's existing role.")
        session.execute(delete(RbacUserRole).where(RbacUserRole.principal_id == principal.id))
        session.add(RbacUserRole(
            principal_id=principal.id,
            role_id=role.id,
            assigned_by=audit_actor(user),
        ))
    session.commit()
    return {"id": local_user.id, "displayName": local_user.display_name, "enabled": local_user.enabled}


@app.delete("/api/v1/auth/direct/users/{user_id}")
def delete_local_user(
    user_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    permanent: Annotated[bool, Query()] = False,
):
    _require_application_permission(session, user, "rbac.manage")
    local_user = session.get(LocalUser, user_id)
    if local_user is None:
        raise WorkflowError(404, "user_not_found", "User not found.")
    if local_user.id == user["oid"]:
        raise WorkflowError(409, "cannot_delete_self", "You cannot delete the currently signed-in account.")

    principal = session.scalar(
        select(RbacPrincipal).where(
            RbacPrincipal.tenant_id == LOCAL_TENANT_ID,
            RbacPrincipal.principal_id == local_user.id,
        )
    )
    if permanent:
        _require_permanent_delete_access(session, user)
        if principal is not None:
            session.execute(delete(RbacUserRole).where(RbacUserRole.principal_id == principal.id))
            session.delete(principal)
        session.delete(local_user)
        session.commit()
        return {"id": user_id, "deleted": True, "permanent": True}

    now = utc_now()
    actor = audit_actor(user)
    local_user.deleted_at = now
    local_user.deleted_by = actor
    local_user.enabled = False
    if principal is not None:
        principal.deleted_at = now
        principal.deleted_by = actor
        principal.enabled = False
    session.commit()
    return {"id": user_id, "deleted": True, "permanent": False}


@app.post("/api/v1/auth/direct/users/{user_id}/restore")
def restore_local_user(
    user_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_permanent_delete_access(session, user)
    local_user = session.get(LocalUser, user_id)
    if local_user is None:
        raise WorkflowError(404, "user_not_found", "User not found.")
    local_user.deleted_at = None
    local_user.deleted_by = None
    local_user.enabled = True
    principal = session.scalar(
        select(RbacPrincipal).where(
            RbacPrincipal.tenant_id == LOCAL_TENANT_ID,
            RbacPrincipal.principal_id == local_user.id,
        )
    )
    if principal is not None:
        principal.deleted_at = None
        principal.deleted_by = None
        principal.enabled = True
    session.commit()
    return {"id": user_id, "restored": True}


@app.get("/api/v1/connectors/status")
def connector_status(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    include_deleted: Annotated[bool, Query()] = False,
):
    access = _require_application_permission(session, user, "connector.view")
    show_deleted = include_deleted and access.is_admin_or_super
    values = _worker_environment()
    query = (
        select(GraphSyncCursor)
        .join(Mailbox, Mailbox.id == GraphSyncCursor.mailbox_id)
        .options(joinedload(GraphSyncCursor.mailbox))
        .order_by(GraphSyncCursor.folder_name)
    )
    if not show_deleted:
        query = query.where(Mailbox.deleted_at.is_(None))
    cursors = session.scalars(query).all()
    mailbox_ids = [cursor.mailbox.id for cursor in cursors]
    grants_by_mailbox: dict[str, list[dict[str, str]]] = {}
    if mailbox_ids:
        principals = session.scalars(
            select(RbacPrincipal).where(RbacPrincipal.deleted_at.is_(None), RbacPrincipal.enabled.is_(True))
        ).all()
        principal_row_by_key = {(p.tenant_id, p.principal_id): p.id for p in principals}
        active_grants = session.scalars(
            select(MailboxGrant).where(
                MailboxGrant.mailbox_id.in_(mailbox_ids),
                MailboxGrant.principal_type == "user",
                MailboxGrant.deleted_at.is_(None),
                MailboxGrant.enabled.is_(True),
            )
        ).all()
        for grant in active_grants:
            row_id = principal_row_by_key.get((grant.tenant_id, grant.principal_id))
            if row_id:
                grants_by_mailbox.setdefault(grant.mailbox_id, []).append({
                    "principalRowId": row_id,
                    "role": grant.role,
                })
    try:
        poll_interval = int(values.get("GRAPH_POLL_INTERVAL_SECONDS", "60"))
    except ValueError:
        poll_interval = 60
    grouped_cursors: dict[str, list[GraphSyncCursor]] = {}
    for cursor in cursors:
        grouped_cursors.setdefault(cursor.mailbox.id, []).append(cursor)

    mailbox_rows = []
    for mailbox_id, mb_cursors in grouped_cursors.items():
        primary = next((c for c in mb_cursors if c.include_subfolders), None) or next(
            (c for c in mb_cursors if c.folder_id.lower() == "inbox"), mb_cursors[0]
        )
        mb = primary.mailbox
        last_sync = max(
            (c.last_successful_sync_at for c in mb_cursors if c.last_successful_sync_at is not None),
            default=None,
        )
        last_err = next((c.last_error for c in mb_cursors if c.last_error), None)
        mailbox_rows.append({
            "id": mb.id,
            "name": mb.name,
            "email": mb.email,
            "category": mb.category,
            "folderId": primary.folder_id,
            "folderName": primary.folder_name,
            "includeSubfolders": any(c.include_subfolders for c in mb_cursors),
            "subfolderCount": max(0, len(mb_cursors) - 1),
            "enabled": any(c.enabled for c in mb_cursors) and mb.enabled,
            "healthStatus": mb.health_status,
            "acknowledgementMinutes": max(1, mb.ack_sla_seconds // 60),
            "supervisorAlertMinutes": max(1, mb.supervisor_alert_seconds // 60),
            "repeatMinutes": max(1, mb.alert_repeat_seconds // 60),
            "firstLevelSupervisorEmail": mb.first_level_supervisor_email or "",
            "higherLevelSupervisorEmail": mb.higher_level_supervisor_email or "",
            "alertChannel": mb.alert_channel or "mail",
            "teamsWebhookUrl": mb.teams_webhook_url or "",
            "supervisorAlertCount": int(mb.supervisor_alert_count or 0),
            "assignedGrants": grants_by_mailbox.get(mb.id, []),
            "lastSuccessfulSyncAt": _iso(last_sync),
            "lastError": last_err,
            "deletedAt": _iso(mb.deleted_at),
            "deletedBy": mb.deleted_by,
        })

    return {
        "isAdminOrSuper": access.is_admin_or_super,
        "credentials": {
            "tenantId": values.get("GRAPH_TENANT_ID", ""),
            "clientId": values.get("GRAPH_CLIENT_ID", ""),
            "configured": bool(
                values.get("GRAPH_TENANT_ID")
                and values.get("GRAPH_CLIENT_ID")
                and values.get("GRAPH_CLIENT_SECRET")
            ),
            "pollIntervalSeconds": poll_interval,
        },
        "mailboxes": mailbox_rows,
    }


@app.put("/api/v1/connectors/credentials")
def configure_connector_credentials(
    body: ConnectorCredentialsRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.configure")
    _write_worker_environment({
        "GRAPH_TENANT_ID": body.tenantId,
        "GRAPH_CLIENT_ID": body.clientId,
        "GRAPH_CLIENT_SECRET": body.clientSecret,
        "GRAPH_POLL_INTERVAL_SECONDS": str(body.pollIntervalSeconds),
    })
    return {"configured": True, "tenantId": body.tenantId, "clientId": body.clientId}


@app.get("/api/v1/connectors/smtp")
def get_smtp_settings(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.view")
    values = _worker_environment()
    port_raw = values.get("SMTP_PORT", "587").strip()
    return {
        "configured": bool(values.get("SMTP_HOST", "").strip() and values.get("SMTP_FROM_EMAIL", "").strip()),
        "host": values.get("SMTP_HOST", ""),
        "port": int(port_raw) if port_raw.isdigit() else 587,
        "username": values.get("SMTP_USERNAME", ""),
        "hasPassword": bool(values.get("SMTP_PASSWORD", "")),
        "fromEmail": values.get("SMTP_FROM_EMAIL", ""),
        "useTls": values.get("SMTP_USE_TLS", "true").strip().lower() not in {"0", "false", "no"},
        "teamsWebhookUrl": values.get("TEAMS_WEBHOOK_URL", ""),
    }


@app.put("/api/v1/connectors/smtp")
def save_smtp_settings(
    body: SmtpSettingsRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.configure")
    updates = {
        "SMTP_HOST": body.host.strip(),
        "SMTP_PORT": str(body.port),
        "SMTP_USERNAME": body.username.strip(),
        "SMTP_FROM_EMAIL": body.fromEmail.strip(),
        "SMTP_USE_TLS": "true" if body.useTls else "false",
        "TEAMS_WEBHOOK_URL": body.teamsWebhookUrl.strip(),
    }
    if body.password is not None and body.password != "":
        updates["SMTP_PASSWORD"] = body.password
    _write_worker_environment(updates)
    return {"configured": True, "host": updates["SMTP_HOST"], "fromEmail": updates["SMTP_FROM_EMAIL"]}


@app.post("/api/v1/connectors/smtp/test")
def test_smtp_settings(
    body: SmtpTestRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.configure")
    settings = SmtpSettings.from_env()
    if settings is None:
        raise WorkflowError(422, "smtp_not_configured", "Save SMTP host and From email before testing.")
    try:
        send_smtp_email(
            settings,
            body.toEmail.strip(),
            "SYSNET ONE Mail Monitor — SMTP Test Alert",
            "This is a test alert from SYSNET ONE Mail Monitoring Centre confirming SMTP delivery works.",
        )
    except Exception as error:
        raise WorkflowError(502, "smtp_test_failed", f"SMTP test failed: {error}") from error
    return {"sent": True, "toEmail": body.toEmail.strip()}


@app.post("/api/v1/connectors/test")
def test_connector(
    body: ConnectorTestRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.configure")
    settings = _graph_settings_from_worker()
    try:
        result = GraphClient(settings).test_mailbox_access(
            body.mailboxEmail.strip(),
            body.folderId.strip(),
        )
    except GraphSyncError as error:
        raise WorkflowError(
            422,
            "connector_test_failed",
            str(error),
        ) from error
    return {"connected": True, **result}


def _sync_mailbox_assigned_grants(
    session: Session,
    mailbox: Mailbox,
    assigned_grants: list,
    *,
    replace: bool = False,
) -> None:
    desired_keys: set[tuple[str, str]] = set()
    for item in assigned_grants:
        if item.role not in {"engineer", "supervisor", "admin", "management_tv"}:
            raise WorkflowError(422, "invalid_role", "Assigned grant role must be engineer, supervisor, admin, or management_tv.")
        principal = session.get(RbacPrincipal, item.principalRowId)
        if principal is None or principal.deleted_at is not None or not principal.enabled:
            continue
        desired_keys.add((principal.tenant_id, principal.principal_id))
        senior = item.role in {"supervisor", "admin"}
        existing_user_grant = session.scalar(
            select(MailboxGrant).where(
                MailboxGrant.tenant_id == principal.tenant_id,
                MailboxGrant.principal_type == "user",
                MailboxGrant.principal_id == principal.principal_id,
                MailboxGrant.mailbox_id == mailbox.id,
            )
        )
        if existing_user_grant is None:
            session.add(MailboxGrant(
                tenant_id=principal.tenant_id,
                principal_type="user",
                principal_id=principal.principal_id,
                mailbox_id=mailbox.id,
                role=item.role,
                can_view_mail=True,
                can_acknowledge=item.role != "management_tv",
                can_reopen=senior,
                can_export=senior,
                can_configure=item.role == "admin",
                enabled=True,
            ))
        else:
            existing_user_grant.role = item.role
            existing_user_grant.can_view_mail = True
            existing_user_grant.can_acknowledge = item.role != "management_tv"
            existing_user_grant.can_reopen = senior
            existing_user_grant.can_export = senior
            existing_user_grant.can_configure = item.role == "admin"
            existing_user_grant.deleted_at = None
            existing_user_grant.deleted_by = None
            existing_user_grant.enabled = True

    if replace:
        existing_grants = session.scalars(
            select(MailboxGrant).where(
                MailboxGrant.mailbox_id == mailbox.id,
                MailboxGrant.principal_type == "user",
                MailboxGrant.deleted_at.is_(None),
            )
        ).all()
        for grant in existing_grants:
            if (grant.tenant_id, grant.principal_id) not in desired_keys:
                grant.enabled = False


@app.post("/api/v1/connectors/mailboxes")
def configure_connector_mailbox(
    body: ConnectorMailboxRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.configure")
    settings = _graph_settings_from_worker()
    try:
        GraphClient(settings).test_mailbox_access(
            body.email.strip(),
            body.folderId.strip(),
        )
    except GraphSyncError as error:
        raise WorkflowError(
            422,
            "connector_test_failed",
            str(error),
        ) from error
    if body.category not in {
        "Helpdesk",
        "Website Sales",
        "Critical Monitoring",
        "Other Monitoring",
        "Shared / General",
    }:
        raise WorkflowError(422, "invalid_category", "The mailbox category is invalid.")
    try:
        initial_sync = datetime.fromisoformat(
            body.initialSyncFrom.replace("Z", "+00:00")
        )
    except ValueError as error:
        raise WorkflowError(
            422,
            "invalid_initial_sync",
            "Initial sync timestamp must be ISO-8601.",
        ) from error
    if initial_sync.tzinfo is None:
        raise WorkflowError(
            422,
            "invalid_initial_sync",
            "Initial sync timestamp must include a timezone.",
        )
    initial_sync = initial_sync.astimezone(timezone.utc)
    existing = session.scalar(
        select(Mailbox).where(Mailbox.email == body.email.strip().casefold())
    )
    reused_cursor = None
    if existing:
        if existing.deleted_at is not None:
            existing.deleted_at = None
            existing.deleted_by = None
            existing.enabled = True
            existing.name = body.name.strip()
            existing.category = body.category
            existing.health_status = "not_configured"
            existing.ack_sla_seconds = body.acknowledgementMinutes * 60
            existing.supervisor_alert_seconds = body.supervisorAlertMinutes * 60
            existing.alert_repeat_seconds = body.repeatMinutes * 60
            existing.first_level_supervisor_email = body.firstLevelSupervisorEmail.strip() or None
            existing.higher_level_supervisor_email = body.higherLevelSupervisorEmail.strip() or None
            existing.alert_channel = body.alertChannel
            existing.teams_webhook_url = body.teamsWebhookUrl.strip() or None
        elif not existing.enabled:
            raise WorkflowError(409, "mailbox_disabled", "Enable this mailbox before configuring Graph sync.")
        existing_cursor = session.scalar(
            select(GraphSyncCursor).where(
                GraphSyncCursor.mailbox_id == existing.id,
                GraphSyncCursor.folder_id == body.folderId.strip(),
            )
        )
        if existing_cursor:
            if existing_cursor.enabled:
                raise WorkflowError(
                    409,
                    "mailbox_folder_exists",
                    "This mailbox folder is already configured.",
                )
            existing_cursor.folder_name = body.folderName.strip()
            existing_cursor.initial_sync_from = initial_sync
            existing_cursor.enabled = True
            existing_cursor.include_subfolders = body.includeSubfolders
            existing_cursor.delta_link = None
            existing_cursor.last_error = None
            reused_cursor = existing_cursor
        mailbox = existing
    else:
        mailbox = Mailbox(
            id=str(uuid4()),
            name=body.name.strip(),
            email=body.email.strip().casefold(),
            category=body.category,
            provider="microsoft365",
            enabled=True,
            health_status="not_configured",
            ack_sla_seconds=body.acknowledgementMinutes * 60,
            supervisor_alert_seconds=body.supervisorAlertMinutes * 60,
            alert_repeat_seconds=body.repeatMinutes * 60,
            first_level_supervisor_email=body.firstLevelSupervisorEmail.strip() or None,
            higher_level_supervisor_email=body.higherLevelSupervisorEmail.strip() or None,
            alert_channel=body.alertChannel,
            teams_webhook_url=body.teamsWebhookUrl.strip() or None,
        )
        session.add(mailbox)
    if reused_cursor is not None:
        cursor = reused_cursor
    else:
        cursor = GraphSyncCursor(
            id=str(uuid4()),
            mailbox=mailbox,
            folder_id=body.folderId.strip(),
            folder_name=body.folderName.strip(),
            initial_sync_from=initial_sync,
            enabled=True,
            include_subfolders=body.includeSubfolders,
        )
        session.add(cursor)
    session.flush()

    if body.includeSubfolders:
        try:
            graph_client = GraphClient(settings)
            new_cursors = discover_subfolder_cursors(session, graph_client, cursor)
            for sub_cursor in new_cursors:
                sync_folder(session, graph_client, sub_cursor)
        except GraphSyncError:
            pass

    _sync_mailbox_assigned_grants(session, mailbox, body.assignedGrants, replace=False)

    existing_grant = session.scalar(
        select(MailboxGrant).where(
            MailboxGrant.tenant_id == user["tid"],
            MailboxGrant.principal_type == "user",
            MailboxGrant.principal_id == user["oid"],
            MailboxGrant.mailbox_id == mailbox.id,
        )
    )
    if existing_grant is None:
        session.add(MailboxGrant(
            tenant_id=user["tid"],
            principal_type="user",
            principal_id=user["oid"],
            mailbox_id=mailbox.id,
            role="admin",
            can_view_mail=True,
            can_acknowledge=True,
            can_reopen=True,
            can_export=True,
            can_configure=True,
            enabled=True,
        ))
    session.commit()
    return {
        "id": mailbox.id,
        "email": mailbox.email,
        "folderId": cursor.folder_id,
        "enabled": mailbox.enabled,
    }


@app.patch("/api/v1/connectors/mailboxes/{mailbox_id}")
def update_connector_mailbox(
    mailbox_id: str,
    body: ConnectorMailboxUpdateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.configure")
    mailbox = session.get(Mailbox, mailbox_id)
    if mailbox is None or mailbox.deleted_at is not None:
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    if body.name is not None:
        mailbox.name = body.name.strip()
    if body.category is not None:
        clean_category = body.category.strip()
        if not clean_category or len(clean_category) > 40:
            raise WorkflowError(422, "invalid_category", "The mailbox category is invalid.")
        mailbox.category = clean_category
    if body.acknowledgementMinutes is not None:
        mailbox.ack_sla_seconds = body.acknowledgementMinutes * 60
    if body.supervisorAlertMinutes is not None:
        mailbox.supervisor_alert_seconds = body.supervisorAlertMinutes * 60
    if body.repeatMinutes is not None:
        mailbox.alert_repeat_seconds = body.repeatMinutes * 60
    if body.firstLevelSupervisorEmail is not None:
        mailbox.first_level_supervisor_email = body.firstLevelSupervisorEmail.strip() or None
    if body.higherLevelSupervisorEmail is not None:
        mailbox.higher_level_supervisor_email = body.higherLevelSupervisorEmail.strip() or None
    if body.alertChannel is not None:
        mailbox.alert_channel = body.alertChannel
    if body.teamsWebhookUrl is not None:
        mailbox.teams_webhook_url = body.teamsWebhookUrl.strip() or None
    if body.includeSubfolders is not None:
        mb_cursors = session.scalars(
            select(GraphSyncCursor).where(GraphSyncCursor.mailbox_id == mailbox_id)
        ).all()
        root_cursor = next((c for c in mb_cursors if c.folder_id.lower() == "inbox"), mb_cursors[0] if mb_cursors else None)
        if root_cursor is not None:
            root_cursor.include_subfolders = body.includeSubfolders
            if body.includeSubfolders:
                try:
                    settings = _graph_settings_from_worker()
                    graph_client = GraphClient(settings)
                    new_cursors = discover_subfolder_cursors(session, graph_client, root_cursor)
                    for sub_cursor in new_cursors:
                        sync_folder(session, graph_client, sub_cursor)
                    reconcile_mailbox_deliveries(session, graph_client, mailbox_id)
                except (WorkflowError, GraphSyncError):
                    pass
    if body.assignedGrants is not None:
        _sync_mailbox_assigned_grants(session, mailbox, body.assignedGrants, replace=True)
    if body.enabled is not None:
        mailbox.enabled = body.enabled
        if not body.enabled:
            mailbox.health_status = "disabled"
        elif mailbox.health_status == "disabled":
            mailbox.health_status = "not_configured"
        cursors = session.scalars(
            select(GraphSyncCursor).where(GraphSyncCursor.mailbox_id == mailbox_id)
        ).all()
        for cursor in cursors:
            cursor.enabled = body.enabled
    session.commit()
    return {
        "id": mailbox.id,
        "name": mailbox.name,
        "category": mailbox.category,
        "enabled": mailbox.enabled,
        "healthStatus": mailbox.health_status,
    }


@app.delete("/api/v1/connectors/mailboxes/{mailbox_id}")
def delete_connector_mailbox(
    mailbox_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    permanent: Annotated[bool, Query()] = False,
):
    _require_application_permission(session, user, "connector.configure")
    mailbox = session.get(Mailbox, mailbox_id)
    if mailbox is None:
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    if permanent:
        _require_permanent_delete_access(session, user)
        delivery_ids = select(Delivery.id).where(Delivery.mailbox_id == mailbox_id)
        session.execute(delete(AlertSchedule).where(AlertSchedule.delivery_id.in_(delivery_ids)))
        session.execute(delete(AuditEvent).where(AuditEvent.delivery_id.in_(delivery_ids)))
        session.execute(delete(Delivery).where(Delivery.mailbox_id == mailbox_id))
        session.execute(delete(MailboxGrant).where(MailboxGrant.mailbox_id == mailbox_id))
        session.execute(delete(GraphSyncCursor).where(GraphSyncCursor.mailbox_id == mailbox_id))
        session.delete(mailbox)
        session.commit()
        return {
            "id": mailbox_id,
            "removed": True,
            "permanent": True,
        }

    now = utc_now()
    mailbox.deleted_at = now
    mailbox.deleted_by = audit_actor(user)
    mailbox.enabled = False
    mailbox.health_status = "disabled"
    cursors = session.scalars(
        select(GraphSyncCursor).where(GraphSyncCursor.mailbox_id == mailbox_id)
    ).all()
    for cursor in cursors:
        cursor.enabled = False
    session.commit()
    return {
        "id": mailbox_id,
        "removed": True,
        "permanent": False,
    }


@app.post("/api/v1/connectors/mailboxes/{mailbox_id}/restore")
def restore_connector_mailbox(
    mailbox_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_permanent_delete_access(session, user)
    mailbox = session.get(Mailbox, mailbox_id)
    if mailbox is None:
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    mailbox.deleted_at = None
    mailbox.deleted_by = None
    mailbox.enabled = True
    if mailbox.health_status == "disabled":
        mailbox.health_status = "not_configured"
    cursors = session.scalars(
        select(GraphSyncCursor).where(GraphSyncCursor.mailbox_id == mailbox_id)
    ).all()
    for cursor in cursors:
        cursor.enabled = True
    session.commit()
    return {"id": mailbox_id, "restored": True}


@app.post("/api/v1/connectors/mailboxes/{mailbox_id}/sync")
def sync_connector_mailbox_now(
    mailbox_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "connector.configure")
    mailbox = session.get(Mailbox, mailbox_id)
    if mailbox is None or mailbox.deleted_at is not None:
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    settings = _graph_settings_from_worker()
    graph_client = GraphClient(settings)
    try:
        parents = session.scalars(
            select(GraphSyncCursor)
            .options(joinedload(GraphSyncCursor.mailbox))
            .where(
                GraphSyncCursor.mailbox_id == mailbox_id,
                GraphSyncCursor.enabled.is_(True),
                GraphSyncCursor.include_subfolders.is_(True),
            )
        ).all()
        discovered = 0
        for parent in parents:
            discovered += len(discover_subfolder_cursors(session, graph_client, parent))
        cursors = session.scalars(
            select(GraphSyncCursor)
            .options(joinedload(GraphSyncCursor.mailbox))
            .where(GraphSyncCursor.mailbox_id == mailbox_id, GraphSyncCursor.enabled.is_(True))
        ).all()
        inserted = 0
        for cursor in cursors:
            inserted += sync_folder(session, graph_client, cursor)
        reconciled = reconcile_mailbox_deliveries(session, graph_client, mailbox_id)
    except GraphSyncError as error:
        raise WorkflowError(502, "graph_sync_failed", str(error)) from error
    return {
        "id": mailbox_id,
        "discoveredSubfolders": discovered,
        "insertedMessages": inserted,
        **reconciled,
    }


@app.get("/api/v1/settings")
def get_application_settings(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = resolve_application_access(session, user)
    if not access.can("settings.view"):
        raise WorkflowError(403, "permission_denied", "The account cannot view application settings.")
    settings = _application_settings(session)
    return {
        "settings": {
            key: setting["value"]
            for key, setting in settings.items()
        },
        "canConfigure": access.can("settings.configure"),
    }


@app.put("/api/v1/settings")
def update_application_settings(
    body: ApplicationSettingsRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "settings.configure")
    stored = _application_settings(session)
    unknown = set(body.settings) - set(APPLICATION_SETTING_TYPES)
    if unknown:
        raise WorkflowError(422, "invalid_setting", "One or more application setting keys are invalid.")

    for key, value in body.settings.items():
        expected_type, minimum, maximum = APPLICATION_SETTING_TYPES[key]
        if expected_type == "integer":
            if isinstance(value, bool) or not isinstance(value, int) or value < minimum or value > maximum:
                raise WorkflowError(
                    422,
                    "invalid_setting",
                    f"{key} must be an integer from {minimum} to {maximum}.",
                )
        elif not isinstance(value, str) or len(value.strip()) < minimum or len(value.strip()) > maximum:
            raise WorkflowError(
                422,
                "invalid_setting",
                f"{key} must be text from {minimum} to {maximum} characters.",
            )
        if key == "policy.reporting_timezone":
            try:
                ZoneInfo(value.strip())
            except (ZoneInfoNotFoundError, TypeError) as error:
                raise WorkflowError(
                    422,
                    "invalid_timezone",
                    "policy.reporting_timezone must be a valid IANA timezone.",
                ) from error

        row = stored.get(key)
        if row is None:
            raise WorkflowError(404, "setting_not_found", f"Application setting {key} was not found.")
        row = session.scalar(select(ApplicationSetting).where(ApplicationSetting.key == key))
        row.value = {"type": expected_type, "value": value.strip() if expected_type == "text" else value}
        row.updated_at = utc_now()
        row.updated_by = audit_actor(user)

    session.commit()
    return get_application_settings(session, user)


@app.get("/api/v1/rbac/catalog")
def rbac_catalog(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    include_deleted: Annotated[bool, Query()] = False,
):
    access = resolve_application_access(session, user)
    if not access.can("rbac.manage"):
        raise WorkflowError(
            403,
            "permission_denied",
            "The account cannot manage access.",
        )
    show_deleted = include_deleted and access.is_admin_or_super
    permissions = session.scalars(
        select(RbacPermission).where(RbacPermission.enabled.is_(True)).order_by(
            RbacPermission.feature,
            RbacPermission.name,
        )
    ).all()
    roles_query = select(RbacRole).where(RbacRole.enabled.is_(True)).order_by(RbacRole.name)
    if not show_deleted:
        roles_query = roles_query.where(RbacRole.deleted_at.is_(None))
    roles = session.scalars(roles_query).all()
    role_permission_rows = session.execute(
        select(RbacRolePermission.role_id, RbacPermission.key)
        .join(RbacPermission, RbacPermission.id == RbacRolePermission.permission_id)
    ).all()
    role_permissions = {}
    for role_id, key in role_permission_rows:
        role_permissions.setdefault(role_id, []).append(key)
    principals_query = select(RbacPrincipal).order_by(RbacPrincipal.display_name)
    if not show_deleted:
        principals_query = principals_query.where(
            RbacPrincipal.enabled.is_(True),
            RbacPrincipal.deleted_at.is_(None),
        )
    principals = session.scalars(principals_query).all()
    assignments = session.execute(
        select(RbacUserRole.principal_id, RbacUserRole.role_id)
    ).all()
    principal_roles = {}
    for principal_id, role_id in assignments:
        principal_roles.setdefault(principal_id, []).append(role_id)

    return {
        "permissions": [
            {
                "key": permission.key,
                "feature": permission.feature,
                "name": permission.name,
                "description": permission.description,
            }
            for permission in permissions
        ],
        "roles": [
            {
                "id": role.id,
                "key": role.key,
                "name": role.name,
                "description": role.description,
                "isSystem": role.is_system,
                "hierarchyLevel": role.hierarchy_level,
                "controllable": access.can_manage_role(role.hierarchy_level),
                "deletedAt": _iso(role.deleted_at),
                "deletedBy": role.deleted_by,
                "permissionKeys": role_permissions.get(role.id, []),
            }
            for role in roles
        ],
        "principals": [
            {
                "id": principal.id,
                "tenantId": principal.tenant_id,
                "principalId": principal.principal_id,
                "displayName": principal.display_name,
                "email": principal.email,
                "enabled": principal.enabled,
                "deletedAt": _iso(principal.deleted_at),
                "deletedBy": principal.deleted_by,
                "roleIds": principal_roles.get(principal.id, []),
            }
            for principal in principals
        ],
        "currentRoleLevel": access.highest_role_level,
        "isSuperAdministrator": access.is_super_administrator,
        "isAdminOrSuper": access.is_admin_or_super,
        "canCreateRoles": access.can_manage_role(50),
    }


@app.post("/api/v1/rbac/roles")
def create_rbac_role(
    body: RoleCreateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = resolve_application_access(session, user)
    if not access.can_manage_role(50):
        raise WorkflowError(
            403,
            "role_control_denied",
            "The account cannot create roles.",
        )
    clean_name = body.name.strip()
    if not clean_name:
        raise WorkflowError(422, "role_name_required", "A role name is required.")
    role = RbacRole(
        id=str(uuid4()),
        key=f"custom-{uuid4()}",
        name=clean_name,
        description=body.description.strip(),
        is_system=False,
        enabled=True,
        hierarchy_level=50,
    )
    session.add(role)
    session.flush()
    _replace_role_permissions(session, role.id, body.permissionKeys)
    session.commit()
    return {"id": role.id, "name": role.name}


def _replace_role_permissions(
    session: Session,
    role_id: str,
    permission_keys: list[str],
    actor_access: ApplicationAccess | None = None,
) -> None:
    role = session.get(RbacRole, role_id)
    if role is None:
        raise WorkflowError(404, "role_not_found", "Role not found.")
    if actor_access is not None and not actor_access.can_manage_role(role.hierarchy_level):
        raise WorkflowError(
            403,
            "role_control_denied",
            "The account cannot control this role.",
        )
    unique_keys = set(permission_keys)
    permissions = session.scalars(
        select(RbacPermission).where(
            RbacPermission.key.in_(unique_keys),
            RbacPermission.enabled.is_(True),
        )
    ).all()
    if len(permissions) != len(unique_keys):
        raise WorkflowError(422, "invalid_permission", "One or more permissions are invalid.")
    session.execute(delete(RbacRolePermission).where(RbacRolePermission.role_id == role_id))
    session.add_all([
        RbacRolePermission(role_id=role_id, permission_id=permission.id)
        for permission in permissions
    ])


@app.put("/api/v1/rbac/roles/{role_id}/permissions")
def update_rbac_role_permissions(
    role_id: str,
    body: RolePermissionRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = resolve_application_access(session, user)
    _replace_role_permissions(
        session,
        role_id,
        body.permissionKeys,
        actor_access=access,
    )
    session.commit()
    return {"id": role_id, "permissionKeys": body.permissionKeys}


@app.patch("/api/v1/rbac/roles/{role_id}")
def update_rbac_role(
    role_id: str,
    body: RoleUpdateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = resolve_application_access(session, user)
    role = session.get(RbacRole, role_id)
    if role is None or role.deleted_at is not None:
        raise WorkflowError(404, "role_not_found", "Role not found.")
    if not access.can_manage_role(role.hierarchy_level):
        raise WorkflowError(403, "role_control_denied", "The account cannot modify this role.")
    clean_name = body.name.strip()
    if not clean_name:
        raise WorkflowError(422, "role_name_required", "A role name is required.")
    role.name = clean_name
    role.description = body.description.strip()
    if body.permissionKeys is not None:
        _replace_role_permissions(session, role_id, body.permissionKeys, actor_access=access)
    session.commit()
    return {"id": role.id, "name": role.name, "description": role.description}


@app.delete("/api/v1/rbac/roles/{role_id}")
def delete_rbac_role(
    role_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    permanent: Annotated[bool, Query()] = False,
):
    access = resolve_application_access(session, user)
    role = session.get(RbacRole, role_id)
    if role is None:
        raise WorkflowError(404, "role_not_found", "Role not found.")
    if role.key == "super_administrator":
        raise WorkflowError(409, "system_role_protected", "Super Administrator cannot be deleted.")
    if not access.can_manage_role(role.hierarchy_level):
        raise WorkflowError(403, "role_control_denied", "The account cannot delete this role.")
    if permanent:
        _require_permanent_delete_access(session, user)
        session.execute(delete(RbacUserRole).where(RbacUserRole.role_id == role_id))
        session.execute(delete(RbacRolePermission).where(RbacRolePermission.role_id == role_id))
        session.delete(role)
        session.commit()
        return {"id": role_id, "deleted": True, "permanent": True}
    role.deleted_at = utc_now()
    role.deleted_by = audit_actor(user)
    role.enabled = False
    session.commit()
    return {"id": role_id, "deleted": True, "permanent": False}


@app.post("/api/v1/rbac/roles/{role_id}/restore")
def restore_rbac_role(
    role_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_permanent_delete_access(session, user)
    role = session.get(RbacRole, role_id)
    if role is None:
        raise WorkflowError(404, "role_not_found", "Role not found.")
    role.deleted_at = None
    role.deleted_by = None
    role.enabled = True
    session.commit()
    return {"id": role_id, "restored": True}


@app.post("/api/v1/rbac/principals")
def create_rbac_principal(
    body: PrincipalCreateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "rbac.manage")
    principal = RbacPrincipal(
        tenant_id=body.tenantId.strip(),
        principal_id=body.principalId.strip(),
        display_name=body.displayName.strip(),
        email=body.email.strip(),
        enabled=True,
    )
    session.add(principal)
    try:
        session.commit()
    except IntegrityError as error:
        session.rollback()
        raise WorkflowError(409, "principal_exists", "The principal already exists.") from error
    return {"id": principal.id, "displayName": principal.display_name}


@app.patch("/api/v1/rbac/principals/{principal_row_id}")
def update_rbac_principal(
    principal_row_id: str,
    body: PrincipalUpdateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "rbac.manage")
    principal = session.get(RbacPrincipal, principal_row_id)
    if principal is None or principal.deleted_at is not None:
        raise WorkflowError(404, "principal_not_found", "Principal not found.")
    if body.displayName is not None:
        principal.display_name = body.displayName.strip()
    if body.email is not None:
        principal.email = body.email.strip()
    if body.enabled is not None:
        principal.enabled = body.enabled
    session.commit()
    return {"id": principal.id, "displayName": principal.display_name, "email": principal.email, "enabled": principal.enabled}


@app.delete("/api/v1/rbac/principals/{principal_row_id}")
def delete_rbac_principal(
    principal_row_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    permanent: Annotated[bool, Query()] = False,
):
    _require_application_permission(session, user, "rbac.manage")
    principal = session.get(RbacPrincipal, principal_row_id)
    if principal is None:
        raise WorkflowError(404, "principal_not_found", "Principal not found.")
    if principal.principal_id == user["oid"] and principal.tenant_id == user["tid"]:
        raise WorkflowError(409, "cannot_delete_self", "You cannot delete the currently signed-in account.")
    if permanent:
        _require_permanent_delete_access(session, user)
        session.execute(delete(RbacUserRole).where(RbacUserRole.principal_id == principal_row_id))
        session.delete(principal)
        session.commit()
        return {"id": principal_row_id, "deleted": True, "permanent": True}
    principal.deleted_at = utc_now()
    principal.deleted_by = audit_actor(user)
    principal.enabled = False
    session.commit()
    return {"id": principal_row_id, "deleted": True, "permanent": False}


@app.post("/api/v1/rbac/principals/{principal_row_id}/restore")
def restore_rbac_principal(
    principal_row_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_permanent_delete_access(session, user)
    principal = session.get(RbacPrincipal, principal_row_id)
    if principal is None:
        raise WorkflowError(404, "principal_not_found", "Principal not found.")
    principal.deleted_at = None
    principal.deleted_by = None
    principal.enabled = True
    session.commit()
    return {"id": principal_row_id, "restored": True}


@app.post("/api/v1/rbac/principals/{principal_row_id}/roles")
def assign_rbac_role(
    principal_row_id: str,
    body: PrincipalRoleRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = resolve_application_access(session, user)
    principal = session.get(RbacPrincipal, principal_row_id)
    role = session.get(RbacRole, body.roleId)
    if principal is None:
        raise WorkflowError(404, "principal_not_found", "Principal not found.")
    if role is None or not role.enabled:
        raise WorkflowError(404, "role_not_found", "Role not found.")
    if not access.can_manage_role(role.hierarchy_level):
        raise WorkflowError(
            403,
            "role_control_denied",
            "The account cannot assign this role.",
        )
    assignment = RbacUserRole(
        principal_id=principal.id,
        role_id=role.id,
        assigned_by=user["oid"],
    )
    session.add(assignment)
    try:
        session.commit()
    except IntegrityError as error:
        session.rollback()
        raise WorkflowError(409, "role_already_assigned", "The role is already assigned.") from error
    return {"principalId": principal.id, "roleId": role.id}


@app.put("/api/v1/rbac/principals/{principal_row_id}/roles")
def replace_rbac_roles(
    principal_row_id: str,
    body: PrincipalRolesUpdateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    access = resolve_application_access(session, user)
    if not access.can("rbac.manage"):
        raise WorkflowError(
            403,
            "permission_denied",
            "The account cannot manage access.",
        )
    principal = session.get(RbacPrincipal, principal_row_id)
    if principal is None:
        raise WorkflowError(404, "principal_not_found", "Principal not found.")

    unique_role_ids = list(dict.fromkeys(body.roleIds))
    roles = session.scalars(
        select(RbacRole).where(
            RbacRole.id.in_(unique_role_ids),
            RbacRole.enabled.is_(True),
        )
    ).all() if unique_role_ids else []
    if len(roles) != len(unique_role_ids):
        raise WorkflowError(404, "role_not_found", "One or more roles were not found.")

    existing_assignments = session.scalars(
        select(RbacUserRole).where(RbacUserRole.principal_id == principal.id)
    ).all()
    existing_role_ids = {item.role_id for item in existing_assignments}
    existing_roles = session.scalars(
        select(RbacRole).where(RbacRole.id.in_(existing_role_ids))
    ).all() if existing_role_ids else []
    existing_by_id = {role.id: role for role in existing_roles}
    requested_by_id = {role.id: role for role in roles}

    changed_ids = existing_role_ids.symmetric_difference(set(unique_role_ids))
    for role_id in changed_ids:
        target = requested_by_id.get(role_id) or existing_by_id.get(role_id)
        if target and not access.can_manage_role(target.hierarchy_level):
            raise WorkflowError(
                403,
                "role_control_denied",
                f"The account cannot modify the '{target.name}' role.",
            )

    if changed_ids:
        to_remove = [item for item in existing_assignments if item.role_id in (existing_role_ids - set(unique_role_ids))]
        for item in to_remove:
            session.delete(item)
        for role_id in set(unique_role_ids) - existing_role_ids:
            session.add(RbacUserRole(
                principal_id=principal.id,
                role_id=role_id,
                assigned_by=audit_actor(user),
            ))
        session.commit()
    return {"principalId": principal.id, "roleIds": unique_role_ids}


@app.get("/api/v1/rbac/mailbox-grants")
def list_mailbox_grants(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    include_deleted: Annotated[bool, Query()] = False,
):
    access = _require_application_permission(session, user, "rbac.manage")
    show_deleted = include_deleted and access.is_admin_or_super
    grants_query = (
        select(MailboxGrant)
        .options(joinedload(MailboxGrant.mailbox))
        .order_by(MailboxGrant.mailbox_id, MailboxGrant.principal_id)
    )
    if not show_deleted:
        grants_query = grants_query.where(MailboxGrant.deleted_at.is_(None))
    grants = session.scalars(grants_query).all()
    mailboxes = session.scalars(
        select(Mailbox).where(Mailbox.deleted_at.is_(None)).order_by(Mailbox.name)
    ).all()
    return {
        "isAdminOrSuper": access.is_admin_or_super,
        "grants": [
            {
                "id": grant.id,
                "tenantId": grant.tenant_id,
                "principalType": grant.principal_type,
                "principalId": grant.principal_id,
                "mailboxId": grant.mailbox_id,
                "mailboxName": grant.mailbox.name if grant.mailbox else "",
                "mailboxEmail": grant.mailbox.email if grant.mailbox else "",
                "role": grant.role,
                "canViewMail": grant.can_view_mail,
                "canAcknowledge": grant.can_acknowledge,
                "canReopen": grant.can_reopen,
                "canExport": grant.can_export,
                "canConfigure": grant.can_configure,
                "enabled": grant.enabled,
                "deletedAt": _iso(grant.deleted_at),
                "deletedBy": grant.deleted_by,
            }
            for grant in grants
        ],
        "mailboxes": [
            {"id": mailbox.id, "name": mailbox.name, "email": mailbox.email}
            for mailbox in mailboxes
        ],
    }


@app.post("/api/v1/rbac/mailbox-grants")
def create_mailbox_grant(
    body: MailboxGrantCreateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "rbac.manage")
    if body.principalType not in {"user", "group"}:
        raise WorkflowError(422, "invalid_principal_type", "principalType must be 'user' or 'group'.")
    if body.role not in {"engineer", "supervisor", "admin", "management_tv"}:
        raise WorkflowError(422, "invalid_role", "role must be engineer, supervisor, admin, or management_tv.")
    if session.get(Mailbox, body.mailboxId) is None:
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    grant = MailboxGrant(
        tenant_id=body.tenantId,
        principal_type=body.principalType,
        principal_id=body.principalId,
        mailbox_id=body.mailboxId,
        role=body.role,
        can_view_mail=body.canViewMail,
        can_acknowledge=body.canAcknowledge,
        can_reopen=body.canReopen,
        can_export=body.canExport,
        can_configure=body.canConfigure,
        enabled=True,
    )
    session.add(grant)
    try:
        session.commit()
    except IntegrityError as error:
        session.rollback()
        raise WorkflowError(409, "grant_exists", "This mailbox grant already exists.") from error
    return {"id": grant.id}


@app.patch("/api/v1/rbac/mailbox-grants/{grant_id}")
def update_mailbox_grant(
    grant_id: str,
    body: MailboxGrantUpdateRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_application_permission(session, user, "rbac.manage")
    grant = session.get(MailboxGrant, grant_id)
    if grant is None or grant.deleted_at is not None:
        raise WorkflowError(404, "grant_not_found", "Mailbox grant not found.")
    if body.role is not None:
        if body.role not in {"engineer", "supervisor", "admin", "management_tv"}:
            raise WorkflowError(422, "invalid_role", "role must be engineer, supervisor, admin, or management_tv.")
        grant.role = body.role
    if body.enabled is not None:
        grant.enabled = body.enabled
    if body.canViewMail is not None:
        grant.can_view_mail = body.canViewMail
    if body.canAcknowledge is not None:
        grant.can_acknowledge = body.canAcknowledge
    if body.canReopen is not None:
        grant.can_reopen = body.canReopen
    if body.canExport is not None:
        grant.can_export = body.canExport
    if body.canConfigure is not None:
        grant.can_configure = body.canConfigure
    session.commit()
    return {"id": grant.id, "enabled": grant.enabled}


@app.delete("/api/v1/rbac/mailbox-grants/{grant_id}")
def delete_mailbox_grant(
    grant_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    permanent: Annotated[bool, Query()] = False,
):
    _require_application_permission(session, user, "rbac.manage")
    grant = session.get(MailboxGrant, grant_id)
    if grant is None:
        raise WorkflowError(404, "grant_not_found", "Mailbox grant not found.")
    if permanent:
        _require_permanent_delete_access(session, user)
        session.delete(grant)
        session.commit()
        return {"id": grant_id, "deleted": True, "permanent": True}
    grant.deleted_at = utc_now()
    grant.deleted_by = audit_actor(user)
    grant.enabled = False
    session.commit()
    return {"id": grant_id, "deleted": True, "permanent": False}


@app.post("/api/v1/rbac/mailbox-grants/{grant_id}/restore")
def restore_mailbox_grant(
    grant_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    _require_permanent_delete_access(session, user)
    grant = session.get(MailboxGrant, grant_id)
    if grant is None:
        raise WorkflowError(404, "grant_not_found", "Mailbox grant not found.")
    grant.deleted_at = None
    grant.deleted_by = None
    grant.enabled = True
    session.commit()
    return {"id": grant_id, "restored": True}


@app.get("/api/v1/dashboard")
def dashboard(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    app_access = resolve_application_access(session, user)
    is_super_admin = app_access.is_super_administrator
    can_manage_access = app_access.can("rbac.manage")
    can_view_settings = app_access.can("settings.view") or app_access.can("settings.configure")
    can_view_connector = app_access.can("connector.view") or app_access.can("connector.configure")
    has_app_access = is_super_admin or can_manage_access or can_view_settings or can_view_connector
    scoped_mailbox_ids = scope.view_ids | scope.aggregate_mailbox_ids
    if not scoped_mailbox_ids and not scope.can_configure and not has_app_access:
        raise WorkflowError(403, "mailbox_scope_required", "No mailbox grants are assigned to this account.")
    now = utc_now()
    visible_mailboxes = scope.view_ids
    mailboxes = session.scalars(
        select(Mailbox).where(Mailbox.id.in_(visible_mailboxes), Mailbox.deleted_at.is_(None)).order_by(Mailbox.name)
    ).all() if visible_mailboxes else []
    report_timezone = _report_timezone(session)
    mailbox_data = [
        _mailbox_data(session, mailbox, now, report_timezone)
        for mailbox in mailboxes
    ]
    day_start = datetime.combine(
        now.astimezone(report_timezone).date(),
        time.min,
        report_timezone,
    ).astimezone(timezone.utc)
    day_end = day_start + timedelta(days=1)

    if scoped_mailbox_ids:
        pending_cutoff = now - timedelta(minutes=10)
        overdue_cutoff = now - timedelta(minutes=20)
        agg = session.execute(
            select(
                func.count(
                    case((and_(Delivery.status == "pending", Delivery.received_at <= pending_cutoff, Delivery.received_at > overdue_cutoff), 1))
                ).label("pending_count"),
                func.count(
                    case((and_(Delivery.status == "pending", Delivery.received_at <= overdue_cutoff), 1))
                ).label("overdue_count"),
                func.count(
                    case((
                        and_(
                            Delivery.status != "excluded",
                            Delivery.received_at >= day_start,
                            Delivery.received_at < day_end,
                        ),
                        1,
                    ))
                ).label("received_today"),
                func.count(
                    func.distinct(case((and_(Delivery.status == "pending", Delivery.received_at <= pending_cutoff, Delivery.received_at > overdue_cutoff), Delivery.mailbox_id)))
                ).label("mailboxes_pending_count"),
            ).where(Delivery.mailbox_id.in_(scoped_mailbox_ids), Delivery.deleted_at.is_(None))
        ).one()
        pending_count = agg.pending_count or 0
        overdue_count = agg.overdue_count or 0
        received_today = agg.received_today or 0
        mailboxes_pending_count = agg.mailboxes_pending_count or 0
        connected_count = session.scalar(
            select(func.count()).select_from(Mailbox).where(
                Mailbox.id.in_(scoped_mailbox_ids),
                Mailbox.health_status == "healthy",
            )
        ) or 0
    else:
        pending_count = 0
        overdue_count = 0
        received_today = 0
        mailboxes_pending_count = 0
        connected_count = 0

    can_export = any(
        permission["canExport"]
        for mailbox_id, permission in scope.permissions.items()
        if mailbox_id in visible_mailboxes
    )
    return {
        "serverTime": _iso(now),
        "currentUserId": user["oid"],
        "reportTimezone": str(report_timezone),
        "sourceMode": _source_mode(session, scoped_mailbox_ids, connected_count),
        "totalMailboxes": len(scoped_mailbox_ids),
        "connectedMailboxes": connected_count,
        "identityConfigured": get_entra_settings() is not None,
        "permissions": {
            "mailboxes": {
                mailbox_id: permissions
                for mailbox_id, permissions in scope.permissions.items()
                if mailbox_id in visible_mailboxes
            },
            "canConfigure": scope.can_configure or is_super_admin,
            "canManageAccess": can_manage_access,
            "canViewSettings": can_view_settings,
            "canViewConnector": can_view_connector,
            "canViewAggregate": scope.can_view_aggregate or is_super_admin,
            "canViewMail": bool(visible_mailboxes) or is_super_admin,
            "canViewHistory": scope.can_view_history or is_super_admin,
            "canExport": can_export or is_super_admin,
            "aggregateOnly": not (bool(visible_mailboxes) or is_super_admin) and scope.can_view_aggregate,
        },
        "receivedToday": received_today,
        "pendingCount": pending_count,
        "overdueCount": overdue_count,
        "mailboxesPendingCount": mailboxes_pending_count,
        "missedAlertsCount": len(_missed_alerts_rows(session, scoped_mailbox_ids, now, limit=500)),
        "mailboxes": mailbox_data,
    }


@app.get("/api/v1/mailboxes")
def list_mailboxes(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    mailbox_ids = _require_mailbox_scope(resolve_effective_mailbox_access(session, user))
    now = utc_now()
    report_timezone = _report_timezone(session)
    mailboxes = session.scalars(
        select(Mailbox).where(Mailbox.id.in_(mailbox_ids), Mailbox.deleted_at.is_(None)).order_by(Mailbox.name)
    ).all()
    return {
        "items": [
            _mailbox_data(session, mailbox, now, report_timezone)
            for mailbox in mailboxes
        ],
        "serverTime": _iso(now),
    }


@app.get("/api/v1/mailboxes/{mailbox_id}")
def get_mailbox(
    mailbox_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    if mailbox_id not in _require_mailbox_scope(resolve_effective_mailbox_access(session, user)):
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    mailbox = session.get(Mailbox, mailbox_id)
    if mailbox is None:
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    return _mailbox_data(session, mailbox, utc_now(), _report_timezone(session))


@app.get("/api/v1/deliveries")
def list_deliveries(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    mailbox_id: str | None = Query(default=None, alias="mailboxId"),
    status: str = Query(default="pending"),
    search: str | None = None,
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
):
    scope = resolve_effective_mailbox_access(session, user)
    is_super_admin = resolve_application_access(session, user).is_super_administrator
    if not scope.view_ids and not is_super_admin:
        raise WorkflowError(403, "mailbox_scope_required", "No mailbox view grants are assigned to this account.")
    mailbox_ids = scope.view_ids
    if mailbox_id and mailbox_id not in mailbox_ids:
        raise WorkflowError(404, "mailbox_not_found", "Mailbox not found.")
    if not mailbox_ids:
        return {
            "items": [],
            "nextCursor": None,
            "serverTime": _iso(utc_now()),
        }
    if status not in {"pending", "acknowledged", "all"}:
        raise WorkflowError(422, "invalid_status", "Status must be pending, acknowledged, or all.")
    now = utc_now()
    snapshot_at = now
    after = None
    if cursor:
        after = _cursor_decode(cursor)
        snapshot_at = after["snapshotAt"]

    query = select(Delivery).options(joinedload(Delivery.mailbox))
    query = query.where(Delivery.mailbox_id.in_(mailbox_ids), Delivery.deleted_at.is_(None))
    if mailbox_id:
        query = query.where(Delivery.mailbox_id == mailbox_id)
    if status != "all":
        query = query.where(Delivery.status == status)
    if search:
        term = f"%{search.strip()}%"
        query = query.join(Mailbox).where(or_(
            Delivery.subject.ilike(term),
            Delivery.sender_name.ilike(term),
            Delivery.sender_address.ilike(term),
            Mailbox.name.ilike(term),
            Mailbox.email.ilike(term),
        ))

    overdue_group = case((Delivery.due_at <= snapshot_at, 0), else_=1)
    if status == "pending":
        query = query.order_by(overdue_group.asc(), Delivery.received_at.asc(), Delivery.id.asc())
        if after:
            group = int(after["group"])
            received_at = after["receivedAt"]
            query = query.where(or_(
                overdue_group > group,
                and_(
                    overdue_group == group,
                    or_(
                        Delivery.received_at > received_at,
                        and_(Delivery.received_at == received_at, Delivery.id > after["id"]),
                    ),
                ),
            ))
    else:
        query = query.order_by(Delivery.received_at.desc(), Delivery.id.desc())
        if after:
            received_at = after["receivedAt"]
            query = query.where(or_(
                Delivery.received_at < received_at,
                and_(Delivery.received_at == received_at, Delivery.id < after["id"]),
            ))

    selected = session.scalars(query.limit(limit + 1)).unique().all()
    has_more = len(selected) > limit
    page = selected[:limit]
    next_cursor = None
    if has_more and page:
        last = page[-1]
        last_is_overdue = last.due_at.replace(tzinfo=timezone.utc) <= snapshot_at
        next_cursor = _cursor_encode({
            "snapshotAt": _iso(snapshot_at),
            "group": 0 if last_is_overdue else 1,
            "receivedAt": _iso(last.received_at),
            "id": last.id,
        })
    return {
        "items": [_delivery_data(delivery, delivery.mailbox, now) for delivery in page],
        "nextCursor": next_cursor,
        "serverTime": _iso(now),
    }


def _format_recipients(raw_list) -> list[str]:
    if not isinstance(raw_list, list):
        return []
    result = []
    for entry in raw_list:
        if not isinstance(entry, dict):
            continue
        addr = entry.get("emailAddress")
        if not isinstance(addr, dict):
            continue
        email = addr.get("address") or ""
        name = addr.get("name") or ""
        if name and email and name.lower() != email.lower():
            result.append(f"{name} <{email}>")
        elif email or name:
            result.append(email or name)
    return result


def _structured_recipients(items: list | None) -> list[dict[str, str]]:
    if not isinstance(items, list):
        return []
    result = []
    for item in items:
        if not isinstance(item, dict):
            continue
        email_obj = item.get("emailAddress")
        if not isinstance(email_obj, dict):
            continue
        address = str(email_obj.get("address") or "").strip()
        name = str(email_obj.get("name") or "").strip()
        if address:
            result.append({"name": name or address, "address": address})
    return result


@app.get("/api/v1/deliveries/{delivery_id}/content")
def get_delivery_content(
    delivery_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    readonly: Annotated[bool, Query()] = False,
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = session.scalar(
        select(Delivery)
        .options(joinedload(Delivery.mailbox))
        .where(Delivery.id == delivery_id)
    )
    if delivery is None or delivery.deleted_at is not None or delivery.mailbox_id not in scope.view_ids:
        raise WorkflowError(404, "delivery_not_found", "Delivery not found.")

    settings = _graph_settings_from_worker()
    graph = GraphClient(settings)
    try:
        payload = graph.get_message_content(
            delivery.mailbox.email,
            delivery.provider_message_id,
        )
    except GraphSyncError as error:
        raise WorkflowError(502, "graph_fetch_failed", str(error)) from error

    attachments: list[dict] = []
    if payload.get("hasAttachments"):
        try:
            raw_atts = graph.get_message_attachments(
                delivery.mailbox.email,
                delivery.provider_message_id,
            )
            for item in raw_atts:
                if isinstance(item, dict) and item.get("id"):
                    attachments.append({
                        "id": str(item["id"]),
                        "name": str(item.get("name") or "attachment"),
                        "contentType": str(item.get("contentType") or "application/octet-stream"),
                        "size": int(item.get("size") or 0),
                        "isInline": bool(item.get("isInline", False)),
                    })
        except GraphSyncError:
            attachments = []

    body_obj = payload.get("body") if isinstance(payload.get("body"), dict) else {}
    raw_type = str(body_obj.get("contentType", "text")).strip().lower()
    body_type = "html" if raw_type == "html" else "text"
    return {
        "id": delivery.id,
        "mailboxName": delivery.mailbox.name,
        "mailboxEmail": delivery.mailbox.email,
        "messageId": payload.get("internetMessageId") or delivery.provider_message_id,
        "providerMessageId": delivery.provider_message_id,
        "conversationId": payload.get("conversationId") or "",
        "subject": payload.get("subject") or delivery.subject,
        "senderName": delivery.sender_name,
        "senderAddress": delivery.sender_address,
        "claimedById": delivery.claimed_by_id,
        "claimedByName": delivery.claimed_by_name,
        "claimedAt": _iso(delivery.claimed_at),
        "replyToRecipients": _structured_recipients(payload.get("replyTo")),
        "toRecipients": _format_recipients(payload.get("toRecipients")),
        "ccRecipients": _format_recipients(payload.get("ccRecipients")),
        "toRecipientDetails": _structured_recipients(payload.get("toRecipients")),
        "ccRecipientDetails": _structured_recipients(payload.get("ccRecipients")),
        "receivedAt": _iso(delivery.received_at),
        "bodyType": body_type,
        "bodyContent": body_obj.get("content") or "",
        "bodyPreview": payload.get("bodyPreview") or "",
        "hasAttachments": bool(payload.get("hasAttachments", False)),
        "attachments": attachments,
        "outlookUrl": delivery.outlook_url,
    }


@app.get("/api/v1/deliveries/{delivery_id}/attachments/{attachment_id}")
def download_delivery_attachment(
    delivery_id: str,
    attachment_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = session.scalar(
        select(Delivery)
        .options(joinedload(Delivery.mailbox))
        .where(Delivery.id == delivery_id)
    )
    if delivery is None or delivery.deleted_at is not None or delivery.mailbox_id not in scope.view_ids:
        raise WorkflowError(404, "delivery_not_found", "Delivery not found.")

    settings = _graph_settings_from_worker()
    try:
        attachment = GraphClient(settings).get_attachment_content(
            delivery.mailbox.email,
            delivery.provider_message_id,
            attachment_id,
        )
    except GraphSyncError as error:
        raise WorkflowError(502, "graph_fetch_failed", str(error)) from error

    content_b64 = attachment.get("contentBytes")
    if not isinstance(content_b64, str) or not content_b64:
        raise WorkflowError(404, "attachment_not_found", "Attachment content is unavailable.")
    try:
        raw_bytes = base64.b64decode(content_b64)
    except (ValueError, binascii.Error) as error:
        raise WorkflowError(502, "invalid_attachment", "Attachment encoding is invalid.") from error

    filename = str(attachment.get("name") or "attachment").replace('"', "_")
    media_type = str(attachment.get("contentType") or "application/octet-stream")
    return Response(
        content=raw_bytes,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/v1/deliveries/{delivery_id}/reply")
def reply_to_delivery(
    delivery_id: str,
    body: DeliveryReplyRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = session.scalar(
        select(Delivery)
        .options(joinedload(Delivery.mailbox))
        .where(Delivery.id == delivery_id)
    )
    if delivery is None or delivery.deleted_at is not None or delivery.mailbox_id not in scope.view_ids:
        raise WorkflowError(404, "delivery_not_found", "Delivery not found.")
    if delivery.mailbox_id not in scope.acknowledge_ids:
        raise WorkflowError(403, "forbidden", "You do not have permission to reply from this mailbox.")

    to_list = [addr.strip() for addr in body.to if addr.strip()]
    cc_list = [addr.strip() for addr in body.cc if addr.strip()]
    bcc_list = [addr.strip() for addr in body.bcc if addr.strip()]
    if not to_list:
        raise WorkflowError(422, "recipient_required", "At least one recipient in 'To' is required.")

    settings = _graph_settings_from_worker()
    try:
        send_result = GraphClient(settings).send_reply_or_forward(
            delivery.mailbox.email,
            delivery.provider_message_id,
            mode=body.mode,
            to_addresses=to_list,
            cc_addresses=cc_list,
            bcc_addresses=bcc_list,
            subject=body.subject.strip(),
            body_text=body.body,
            attachments=[att.model_dump() for att in body.attachments],
        )
    except GraphSyncError as error:
        raise WorkflowError(502, "graph_send_failed", str(error)) from error

    actor = audit_actor(user)
    event_type = "email_forwarded" if body.mode == "forward" else "email_replied"
    session.add(AuditEvent(
        id=str(uuid4()),
        delivery_id=delivery.id,
        event_type=event_type,
        actor_id=user.get("oid") or actor,
        actor=actor,
        old_state=delivery.status,
        new_state=delivery.status,
        event_data={
            "mode": body.mode,
            "to": to_list,
            "cc": cc_list,
            "bcc": bcc_list,
            "subject": body.subject.strip(),
            "attachmentCount": len(body.attachments),
            "messageId": send_result.get("internetMessageId") or delivery.provider_message_id,
        },
    ))
    acknowledged = False
    if body.acknowledgeAfterSend and delivery.status == "pending":
        acknowledge_delivery(
            session,
            delivery.id,
            expected_version=delivery.version,
            actor=actor,
            actor_id=user.get("oid") or actor,
        )
        acknowledged = True
    else:
        session.commit()

    return {
        "sent": True,
        "mode": body.mode,
        "acknowledged": acknowledged,
        "messageId": send_result.get("internetMessageId"),
        "conversationId": send_result.get("conversationId"),
    }


@app.post("/api/v1/deliveries/{delivery_id}/ticket")
def create_delivery_ticket(
    delivery_id: str,
    body: DeliveryTicketRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = session.scalar(
        select(Delivery)
        .options(joinedload(Delivery.mailbox))
        .where(Delivery.id == delivery_id)
    )
    if delivery is None or delivery.deleted_at is not None or delivery.mailbox_id not in scope.view_ids:
        raise WorkflowError(404, "delivery_not_found", "Delivery not found.")

    now = utc_now()
    ticket_id = f"TKT-{now.strftime('%Y%m%d')}-{str(uuid4())[:6].upper()}"
    actor = audit_actor(user)
    session.add(AuditEvent(
        id=str(uuid4()),
        delivery_id=delivery.id,
        event_type="ticket_created",
        actor_id=user.get("oid") or actor,
        actor=actor,
        old_state=delivery.status,
        new_state=delivery.status,
        event_data={
            "ticketId": ticket_id,
            "title": body.title.strip(),
            "priority": body.priority,
            "category": body.category.strip() or "Support",
            "notes": body.notes.strip(),
            "mailbox": delivery.mailbox.email,
            "sender": delivery.sender_address,
            "messageId": delivery.provider_message_id,
        },
    ))
    session.commit()
    return {
        "ticketId": ticket_id,
        "deliveryId": delivery.id,
        "title": body.title.strip(),
        "priority": body.priority,
        "category": body.category.strip() or "Support",
        "status": "open",
        "createdAt": _iso(now),
    }


@app.delete("/api/v1/deliveries/{delivery_id}")
def delete_delivery(
    delivery_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    permanent: Annotated[bool, Query()] = False,
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = session.get(Delivery, delivery_id)
    if delivery is None or delivery.mailbox_id not in scope.view_ids:
        raise WorkflowError(404, "delivery_not_found", "Delivery not found.")
    if permanent:
        _require_permanent_delete_access(session, user)
        session.execute(delete(AlertSchedule).where(AlertSchedule.delivery_id == delivery_id))
        session.execute(delete(AuditEvent).where(AuditEvent.delivery_id == delivery_id))
        session.delete(delivery)
        session.commit()
        return {"id": delivery_id, "deleted": True, "permanent": True}

    now = utc_now()
    delivery.deleted_at = now
    delivery.deleted_by = audit_actor(user)
    schedules = session.scalars(
        select(AlertSchedule).where(
            AlertSchedule.delivery_id == delivery_id,
            AlertSchedule.status.in_(("pending", "retrying")),
        )
    ).all()
    for schedule in schedules:
        schedule.status = "cancelled"
        schedule.updated_at = now
    session.commit()
    return {"id": delivery_id, "deleted": True, "permanent": False}


@app.post("/api/v1/deliveries/{delivery_id}/ack")
def acknowledge(
    delivery_id: str,
    body: AcknowledgeRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", max_length=128),
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = _require_delivery_grant(
        session,
        delivery_id,
        scope.view_ids,
        scope.acknowledge_ids,
    )
    delivery = acknowledge_delivery(
        session,
        delivery.id,
        body.expectedVersion,
        audit_actor(user),
        idempotency_key=idempotency_key,
        actor_id=user["oid"],
    )
    mailbox = session.get(Mailbox, delivery.mailbox_id)
    return _delivery_data(delivery, mailbox, utc_now())


@app.post("/api/v1/deliveries/{delivery_id}/claim")
def claim_delivery(
    delivery_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = _require_delivery_grant(
        session,
        delivery_id,
        scope.view_ids,
        scope.acknowledge_ids,
    )
    if delivery.status != "pending":
        raise WorkflowError(409, "not_pending", "Only pending emails can be claimed.")
    if delivery.claimed_by_id and delivery.claimed_by_id != user["oid"]:
        raise WorkflowError(
            409,
            "delivery_locked",
            f"This email is already claimed by {delivery.claimed_by_name or 'another operator'}.",
        )
    if delivery.claimed_by_id != user["oid"]:
        actor = audit_actor(user)
        delivery.claimed_by_id = user["oid"]
        delivery.claimed_by_name = actor
        delivery.claimed_at = utc_now()
        session.add(AuditEvent(
            id=str(uuid4()),
            delivery_id=delivery.id,
            event_type="email_claimed",
            actor_id=user["oid"],
            actor=actor,
            old_state=delivery.status,
            new_state=delivery.status,
            event_data={"claimedBy": actor, "source": "manual_claim"},
        ))
        session.commit()
    mailbox = session.get(Mailbox, delivery.mailbox_id)
    return _delivery_data(delivery, mailbox, utc_now())


@app.post("/api/v1/deliveries/{delivery_id}/release")
def release_delivery(
    delivery_id: str,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    app_access = resolve_application_access(session, user)
    delivery = session.get(Delivery, delivery_id)
    if delivery is None or delivery.deleted_at is not None or delivery.mailbox_id not in scope.view_ids:
        raise WorkflowError(404, "delivery_not_found", "Delivery not found.")
    is_owner = delivery.claimed_by_id == user["oid"]
    is_admin_override = (
        app_access.is_super_administrator
        or delivery.mailbox_id in scope.reopen_ids
        or delivery.mailbox_id in scope.configure_ids
    )
    if delivery.claimed_by_id and not is_owner and not is_admin_override:
        raise WorkflowError(
            403,
            "forbidden",
            f"Only {delivery.claimed_by_name or 'the lock owner'} or a supervisor/admin can release this lock.",
        )
    if delivery.claimed_by_id is not None:
        previous_owner = delivery.claimed_by_name
        actor = audit_actor(user)
        delivery.claimed_by_id = None
        delivery.claimed_by_name = None
        delivery.claimed_at = None
        session.add(AuditEvent(
            id=str(uuid4()),
            delivery_id=delivery.id,
            event_type="email_released",
            actor_id=user["oid"],
            actor=actor,
            old_state=delivery.status,
            new_state=delivery.status,
            event_data={"releasedFrom": previous_owner, "releasedBy": actor},
        ))
        session.commit()
    mailbox = session.get(Mailbox, delivery.mailbox_id)
    return _delivery_data(delivery, mailbox, utc_now())


@app.post("/api/v1/deliveries/bulk-acknowledge")
def bulk_acknowledge_deliveries(
    body: BulkDeliveryActionRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    actor = audit_actor(user)
    acknowledged_ids: list[str] = []
    for delivery_id in dict.fromkeys(body.deliveryIds):
        delivery = session.get(Delivery, delivery_id)
        if (
            delivery is None
            or delivery.deleted_at is not None
            or delivery.mailbox_id not in scope.acknowledge_ids
            or delivery.status != "pending"
        ):
            continue
        acknowledge_delivery(
            session,
            delivery.id,
            expected_version=delivery.version,
            actor=actor,
            actor_id=user["oid"],
        )
        acknowledged_ids.append(delivery_id)
    return {
        "acknowledgedIds": acknowledged_ids,
        "count": len(acknowledged_ids),
    }


@app.post("/api/v1/deliveries/bulk-delete")
def bulk_delete_deliveries(
    body: BulkDeliveryActionRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    actor = audit_actor(user)
    now = utc_now()
    deleted_ids: list[str] = []
    for delivery_id in dict.fromkeys(body.deliveryIds):
        delivery = session.get(Delivery, delivery_id)
        if delivery is None or delivery.deleted_at is not None or delivery.mailbox_id not in scope.view_ids:
            continue
        delivery.deleted_at = now
        delivery.deleted_by = actor
        schedules = session.scalars(
            select(AlertSchedule).where(
                AlertSchedule.delivery_id == delivery.id,
                AlertSchedule.status.in_(("pending", "retrying")),
            )
        ).all()
        for schedule in schedules:
            schedule.status = "cancelled"
            schedule.updated_at = now
        deleted_ids.append(delivery_id)
    session.commit()
    return {
        "deletedIds": deleted_ids,
        "count": len(deleted_ids),
    }


@app.post("/api/v1/deliveries/{delivery_id}/reopen")
def reopen(
    delivery_id: str,
    body: ReopenRequest,
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
):
    scope = resolve_effective_mailbox_access(session, user)
    delivery = _require_delivery_grant(
        session,
        delivery_id,
        scope.view_ids,
        scope.reopen_ids,
    )
    delivery = reopen_delivery(
        session,
        delivery.id,
        body.expectedVersion,
        audit_actor(user),
        body.reason,
        actor_id=user["oid"],
    )
    mailbox = session.get(Mailbox, delivery.mailbox_id)
    return _delivery_data(delivery, mailbox, utc_now())


@app.get("/api/v1/history")
def history(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    search: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
):
    scope = resolve_effective_mailbox_access(session, user)
    is_super_admin = resolve_application_access(session, user).is_super_administrator
    if not scope.history_all_ids and not scope.history_own_ids:
        if is_super_admin:
            return {"items": [], "serverTime": _iso(utc_now())}
        raise WorkflowError(403, "mailbox_scope_required", "No history grants are assigned to this account.")
    query = (
        select(AuditEvent)
        .options(joinedload(AuditEvent.delivery).joinedload(Delivery.mailbox))
        .join(AuditEvent.delivery)
        .where(or_(
            Delivery.mailbox_id.in_(scope.history_all_ids) if scope.history_all_ids else False,
            and_(
                Delivery.mailbox_id.in_(scope.history_own_ids),
                AuditEvent.actor_id == user["oid"],
            ) if scope.history_own_ids else False,
        ))
        .order_by(AuditEvent.occurred_at.desc(), AuditEvent.id.desc())
    )
    if search:
        term = f"%{search.strip()}%"
        query = query.join(Delivery.mailbox).where(or_(
            Delivery.subject.ilike(term),
            AuditEvent.actor.ilike(term),
            AuditEvent.reason.ilike(term),
            Mailbox.name.ilike(term),
        ))
    events = session.scalars(query.limit(limit)).unique().all()
    return {
        "items": [{
            "id": event.id,
            "deliveryId": event.delivery_id,
            "mailboxId": event.delivery.mailbox_id,
            "mailboxName": event.delivery.mailbox.name,
            "mailboxEmail": event.delivery.mailbox.email,
            "subject": event.delivery.subject,
            "senderName": event.delivery.sender_name,
            "senderAddress": event.delivery.sender_address,
            "toRecipients": event.delivery.to_recipients or "",
            "ccRecipients": event.delivery.cc_recipients or "",
            "receivedAt": _iso(event.delivery.received_at),
            "status": event.delivery.status,
            "folderName": event.delivery.folder_name or "Inbox",
            "providerMessageId": event.delivery.provider_message_id,
            "deletedAt": _iso(event.delivery.deleted_at) if event.delivery.deleted_at else None,
            "actor": event.actor,
            "eventType": event.event_type,
            "oldState": event.old_state,
            "newState": event.new_state,
            "occurredAt": _iso(event.occurred_at),
            "reason": event.reason,
            "breached": bool(event.event_data.get("breached", False)),
            "version": event.event_data.get("version"),
        } for event in events],
        "serverTime": _iso(utc_now()),
    }


@app.get("/api/v1/alerts")
def list_alerts(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
):
    scope = resolve_effective_mailbox_access(session, user)
    scoped_ids = scope.view_ids | scope.aggregate_mailbox_ids
    now = utc_now()
    if not scoped_ids:
        return {"items": [], "serverTime": _iso(now)}

    schedules = session.scalars(
        select(AlertSchedule)
        .options(joinedload(AlertSchedule.delivery).joinedload(Delivery.mailbox))
        .join(AlertSchedule.delivery)
        .where(
            Delivery.mailbox_id.in_(scoped_ids),
            Delivery.deleted_at.is_(None),
            AlertSchedule.dispatched_at.is_not(None),
            AlertSchedule.attempts > 0,
        )
        .order_by(AlertSchedule.dispatched_at.desc(), AlertSchedule.id.desc())
        .limit(limit)
    ).unique().all()

    items = []
    for schedule in schedules:
        delivery = schedule.delivery
        mailbox = delivery.mailbox
        start_ts = schedule.dispatched_at or schedule.due_at or schedule.created_at
        end_ts = delivery.acknowledged_at or now
        duration_seconds = max(0, int((end_ts - start_ts).total_seconds())) if start_ts else 0
        fix_seconds = (
            max(0, int((delivery.acknowledged_at - start_ts).total_seconds()))
            if delivery.acknowledged_at and start_ts
            else None
        )
        higher_notified = int(schedule.escalation_level or 1) >= 2
        items.append({
            "id": schedule.id,
            "deliveryId": schedule.delivery_id,
            "mailboxId": mailbox.id,
            "mailboxName": mailbox.name,
            "mailboxEmail": mailbox.email,
            "subject": delivery.subject,
            "senderName": delivery.sender_name,
            "senderAddress": delivery.sender_address,
            "firstLevelSupervisorEmail": schedule.recipient or mailbox.first_level_supervisor_email or "",
            "higherLevelSupervisorEmail": mailbox.higher_level_supervisor_email or "",
            "higherLevelNotified": higher_notified,
            "escalationLevel": int(schedule.escalation_level or 1),
            "channel": schedule.channel or mailbox.alert_channel or "mail",
            "status": schedule.status,
            "sequence": schedule.sequence,
            "attempts": schedule.attempts,
            "dueAt": _iso(schedule.due_at),
            "dispatchedAt": _iso(schedule.dispatched_at),
            "createdAt": _iso(schedule.created_at),
            "acknowledgedAt": _iso(delivery.acknowledged_at),
            "acknowledgedBy": delivery.acknowledged_by,
            "deliveryStatus": delivery.status,
            "lastError": schedule.last_error,
            "alertDurationSeconds": duration_seconds,
            "fixSeconds": fix_seconds,
        })
    return {"items": items, "serverTime": _iso(now)}


def _missed_alerts_rows(
    session: Session,
    scoped_ids: set[str],
    now: datetime,
    limit: int = 200,
) -> list[dict]:
    if not scoped_ids:
        return []
    schedules = session.scalars(
        select(AlertSchedule)
        .options(joinedload(AlertSchedule.delivery).joinedload(Delivery.mailbox))
        .join(AlertSchedule.delivery)
        .where(
            Delivery.mailbox_id.in_(scoped_ids),
            Delivery.deleted_at.is_(None),
            AlertSchedule.dispatched_at.is_not(None),
        )
        .order_by(AlertSchedule.dispatched_at.desc(), AlertSchedule.id.desc())
        .limit(limit)
    ).unique().all()

    missed_cutoff = timedelta(minutes=5)
    items: list[dict] = []
    for schedule in schedules:
        delivery = schedule.delivery
        mailbox = delivery.mailbox
        alert_sent_at = schedule.dispatched_at
        if alert_sent_at is None:
            continue
        if alert_sent_at.tzinfo is None:
            alert_sent_at = alert_sent_at.replace(tzinfo=timezone.utc)
        ack_at = delivery.acknowledged_at
        if ack_at is not None and ack_at.tzinfo is None:
            ack_at = ack_at.replace(tzinfo=timezone.utc)

        deadline = alert_sent_at + missed_cutoff
        is_missed = (ack_at is None and now >= deadline) or (ack_at is not None and ack_at > deadline)
        if not is_missed:
            continue

        end_ts = ack_at or now
        response_delay_sec = max(0, int((end_ts - alert_sent_at).total_seconds()))
        items.append({
            "id": schedule.id,
            "deliveryId": delivery.id,
            "mailboxId": mailbox.id,
            "mailboxName": mailbox.name,
            "mailboxEmail": mailbox.email,
            "subject": delivery.subject,
            "senderName": delivery.sender_name,
            "senderAddress": delivery.sender_address,
            "supervisorEmail": schedule.recipient or mailbox.first_level_supervisor_email or "",
            "higherSupervisorEmail": mailbox.higher_level_supervisor_email or "",
            "channel": schedule.channel or mailbox.alert_channel or "mail",
            "escalationLevel": schedule.escalation_level,
            "attempts": schedule.attempts,
            "alertSentAt": _iso(alert_sent_at),
            "missedAt": _iso(deadline),
            "acknowledgedAt": _iso(ack_at),
            "acknowledgedBy": delivery.acknowledged_by,
            "deliveryStatus": delivery.status,
            "responseDelaySeconds": response_delay_sec,
            "version": delivery.version,
        })
    return items


@app.get("/api/v1/alerts/missed")
def list_missed_alerts(
    session: Annotated[Session, Depends(get_db)],
    user: Annotated[dict, Depends(get_current_user)],
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
):
    scope = resolve_effective_mailbox_access(session, user)
    scoped_ids = scope.view_ids | scope.aggregate_mailbox_ids
    now = utc_now()
    items = _missed_alerts_rows(session, scoped_ids, now, limit=limit)
    active_missed = sum(1 for item in items if item["deliveryStatus"] == "pending")
    return {
        "items": items,
        "missedCount": len(items),
        "activeMissedCount": active_missed,
        "serverTime": _iso(now),
    }


