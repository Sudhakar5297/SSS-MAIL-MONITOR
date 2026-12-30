from uuid import UUID

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class LocalLoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=1024)


class LocalUserCreateRequest(BaseModel):
    username: str = Field(min_length=3, max_length=128)
    password: str = Field(min_length=8, max_length=1024)
    displayName: str = Field(min_length=1, max_length=200)
    roleId: str = Field(min_length=36, max_length=36)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        clean = value.strip()
        if not clean.replace(".", "").replace("_", "").replace("-", "").isalnum():
            raise ValueError("Username may contain only letters, numbers, dots, underscores, and hyphens.")
        return clean


class LocalUserUpdateRequest(BaseModel):
    displayName: str | None = Field(default=None, min_length=1, max_length=200)
    password: str | None = Field(default=None, min_length=8, max_length=1024)
    enabled: bool | None = None
    roleId: str | None = Field(default=None, min_length=36, max_length=36)


class DirectBootstrapRequest(BaseModel):
    username: str = Field(min_length=3, max_length=128)
    password: str = Field(min_length=8, max_length=1024)
    displayName: str = Field(min_length=1, max_length=200)

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        clean = value.strip()
        if not clean.replace(".", "").replace("_", "").replace("-", "").isalnum():
            raise ValueError("Username may contain only letters, numbers, dots, underscores, and hyphens.")
        return clean


class AcknowledgeRequest(BaseModel):
    expectedVersion: int = Field(ge=1)


class ReopenRequest(BaseModel):
    expectedVersion: int = Field(ge=1)
    reason: str = Field(min_length=1, max_length=2000)


class RoleCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(max_length=1000)
    permissionKeys: list[str] = Field(default_factory=list)


class RoleUpdateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=1000)
    permissionKeys: list[str] | None = None


class RolePermissionRequest(BaseModel):
    permissionKeys: list[str] = Field(default_factory=list)


class PrincipalCreateRequest(BaseModel):
    tenantId: str = Field(min_length=36, max_length=36)
    principalId: str = Field(min_length=36, max_length=36)
    displayName: str = Field(min_length=1, max_length=200)
    email: str = Field(min_length=1, max_length=254)

    @field_validator("tenantId", "principalId")
    @classmethod
    def validate_uuid(cls, value: str) -> str:
        try:
            return str(UUID(value))
        except ValueError as error:
            raise ValueError("Must be a UUID.") from error


class PrincipalUpdateRequest(BaseModel):
    displayName: str | None = Field(default=None, min_length=1, max_length=200)
    email: str | None = Field(default=None, min_length=1, max_length=254)
    enabled: bool | None = None


class PrincipalRoleRequest(BaseModel):
    roleId: str = Field(min_length=36, max_length=36)


class PrincipalRolesUpdateRequest(BaseModel):
    roleIds: list[str] = Field(default_factory=list)


class ApplicationSettingsRequest(BaseModel):
    settings: dict[str, Any]


class ConnectorCredentialsRequest(BaseModel):
    tenantId: str = Field(min_length=36, max_length=36)
    clientId: str = Field(min_length=36, max_length=36)
    clientSecret: str = Field(min_length=1, max_length=4096)
    pollIntervalSeconds: int = Field(default=60, ge=10, le=3600)

    @field_validator("tenantId", "clientId")
    @classmethod
    def validate_uuid(cls, value: str) -> str:
        try:
            return str(UUID(value))
        except ValueError as error:
            raise ValueError("Must be a UUID.") from error


class ConnectorTestRequest(BaseModel):
    mailboxEmail: str = Field(min_length=3, max_length=254)
    folderId: str = Field(min_length=1, max_length=512)


class MailboxAssignmentItem(BaseModel):
    principalRowId: str = Field(min_length=1, max_length=36)
    role: str = Field(default="engineer")


class ConnectorMailboxRequest(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    email: str = Field(min_length=3, max_length=254)
    category: str = Field(min_length=1, max_length=40)
    folderId: str = Field(min_length=1, max_length=512)
    folderName: str = Field(min_length=1, max_length=160)
    initialSyncFrom: str = Field(min_length=20, max_length=40)
    acknowledgementMinutes: int = Field(default=5, ge=1, le=1440)
    supervisorAlertMinutes: int = Field(default=10, ge=1, le=1440)
    repeatMinutes: int = Field(default=5, ge=1, le=1440)
    includeSubfolders: bool = False
    firstLevelSupervisorEmail: str = Field(default="", max_length=254)
    higherLevelSupervisorEmail: str = Field(default="", max_length=254)
    alertChannel: Literal["mail", "teams", "both"] = "mail"
    teamsWebhookUrl: str = Field(default="", max_length=1000)
    assignedGrants: list[MailboxAssignmentItem] = Field(default_factory=list)


class ConnectorMailboxUpdateRequest(BaseModel):
    enabled: bool | None = None
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, min_length=1, max_length=40)
    acknowledgementMinutes: int | None = Field(default=None, ge=1, le=1440)
    supervisorAlertMinutes: int | None = Field(default=None, ge=1, le=1440)
    repeatMinutes: int | None = Field(default=None, ge=1, le=1440)
    includeSubfolders: bool | None = None
    firstLevelSupervisorEmail: str | None = Field(default=None, max_length=254)
    higherLevelSupervisorEmail: str | None = Field(default=None, max_length=254)
    alertChannel: Literal["mail", "teams", "both"] | None = None
    teamsWebhookUrl: str | None = Field(default=None, max_length=1000)
    assignedGrants: list[MailboxAssignmentItem] | None = None


class SmtpSettingsRequest(BaseModel):
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=587, ge=1, le=65535)
    username: str = Field(default="", max_length=254)
    password: str | None = Field(default=None, max_length=1024)
    fromEmail: str = Field(min_length=3, max_length=254)
    useTls: bool = True
    teamsWebhookUrl: str = Field(default="", max_length=1000)


class SmtpTestRequest(BaseModel):
    toEmail: str = Field(min_length=3, max_length=254)


class MailboxGrantCreateRequest(BaseModel):
    tenantId: str = Field(min_length=36, max_length=36)
    principalType: str = Field(default="user")
    principalId: str = Field(min_length=36, max_length=36)
    mailboxId: str = Field(min_length=1, max_length=36)
    role: str
    canViewMail: bool = True
    canAcknowledge: bool = False
    canReopen: bool = False
    canExport: bool = False
    canConfigure: bool = False

    @field_validator("tenantId", "principalId")
    @classmethod
    def validate_uuid(cls, value: str) -> str:
        try:
            return str(UUID(value))
        except ValueError as error:
            raise ValueError("Must be a UUID.") from error


class MailboxGrantUpdateRequest(BaseModel):
    enabled: bool | None = None
    role: str | None = None
    canViewMail: bool | None = None
    canAcknowledge: bool | None = None
    canReopen: bool | None = None
    canExport: bool | None = None
    canConfigure: bool | None = None


class ReplyAttachmentItem(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    contentType: str = Field(default="application/octet-stream", max_length=120)
    contentBytes: str = Field(min_length=1)


class DeliveryReplyRequest(BaseModel):
    mode: Literal["reply", "reply_all", "forward"]
    to: list[str] = Field(default_factory=list)
    cc: list[str] = Field(default_factory=list)
    bcc: list[str] = Field(default_factory=list)
    subject: str = Field(min_length=1, max_length=998)
    body: str = Field(min_length=1, max_length=100000)
    attachments: list[ReplyAttachmentItem] = Field(default_factory=list)
    acknowledgeAfterSend: bool = True


class DeliveryTicketRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    priority: Literal["low", "medium", "high", "urgent"] = "medium"
    category: str = Field(default="Support", max_length=120)
    notes: str = Field(default="", max_length=4000)


class BulkDeliveryActionRequest(BaseModel):
    deliveryIds: list[str] = Field(min_length=1, max_length=200)
