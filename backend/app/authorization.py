from dataclasses import dataclass, field

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from .models import (
    Mailbox,
    MailboxGrant,
    RbacPermission,
    RbacPrincipal,
    RbacRole,
    RbacRolePermission,
    RbacUserRole,
)


@dataclass
class MailboxAccess:
    permissions: dict[str, dict[str, bool]] = field(default_factory=dict)
    roles: dict[str, set[str]] = field(default_factory=dict)
    aggregate_mailbox_ids: set[str] = field(default_factory=set)

    @property
    def view_ids(self) -> set[str]:
        return {
            mailbox_id for mailbox_id, permission in self.permissions.items()
            if permission["canViewMail"]
        }

    @property
    def acknowledge_ids(self) -> set[str]:
        return {
            mailbox_id for mailbox_id, permission in self.permissions.items()
            if permission["canAcknowledge"]
        }

    @property
    def reopen_ids(self) -> set[str]:
        return {
            mailbox_id for mailbox_id, permission in self.permissions.items()
            if permission["canReopen"]
        }

    @property
    def history_all_ids(self) -> set[str]:
        return {
            mailbox_id for mailbox_id, roles in self.roles.items()
            if "supervisor" in roles or "admin" in roles
        } & self.view_ids

    @property
    def history_own_ids(self) -> set[str]:
        return {
            mailbox_id for mailbox_id, roles in self.roles.items()
            if "engineer" in roles
        } & self.view_ids

    @property
    def can_configure(self) -> bool:
        return any(
            permission["canConfigure"]
            for permission in self.permissions.values()
        )

    @property
    def can_view_aggregate(self) -> bool:
        return bool(self.aggregate_mailbox_ids)

    @property
    def can_view_history(self) -> bool:
        return bool(self.history_all_ids or self.history_own_ids)


@dataclass
class ApplicationAccess:
    permission_keys: set[str] = field(default_factory=set)
    role_keys: set[str] = field(default_factory=set)
    highest_role_level: int = 0

    def can(self, permission_key: str) -> bool:
        return self.is_super_administrator or permission_key in self.permission_keys

    @property
    def is_super_administrator(self) -> bool:
        return "super_administrator" in self.role_keys

    @property
    def is_admin_or_super(self) -> bool:
        return "super_administrator" in self.role_keys or "administrator" in self.role_keys

    def can_manage_role(self, target_level: int) -> bool:
        if not self.can("rbac.manage"):
            return False
        if self.is_super_administrator:
            return True
        return self.highest_role_level > target_level


def resolve_application_access(session: Session, user: dict) -> ApplicationAccess:
    rows = session.execute(
        select(RbacPermission.key, RbacRole.key, RbacRole.hierarchy_level)
        .select_from(RbacPermission)
        .join(RbacRolePermission, RbacRolePermission.permission_id == RbacPermission.id)
        .join(RbacRole, RbacRole.id == RbacRolePermission.role_id)
        .join(RbacUserRole, RbacUserRole.role_id == RbacRole.id)
        .join(RbacPrincipal, RbacPrincipal.id == RbacUserRole.principal_id)
        .where(
            RbacPrincipal.tenant_id == user["tid"],
            RbacPrincipal.principal_id == user["oid"],
            RbacPrincipal.enabled.is_(True),
            RbacPrincipal.deleted_at.is_(None),
            RbacRole.enabled.is_(True),
            RbacRole.deleted_at.is_(None),
            RbacPermission.enabled.is_(True),
        )
    ).all()
    permission_keys = {row[0] for row in rows}
    role_keys = {row[1] for row in rows}
    highest_role_level = max((row[2] for row in rows), default=0)
    return ApplicationAccess(
        permission_keys=permission_keys,
        role_keys=role_keys,
        highest_role_level=highest_role_level,
    )


def resolve_mailbox_access(session: Session, user: dict) -> MailboxAccess:
    tenant_id = user["tid"]
    user_id = user["oid"]
    group_ids = user.get("groups", [])
    if not isinstance(group_ids, list):
        group_ids = []
    group_ids = [group_id for group_id in group_ids if isinstance(group_id, str)]

    principals = [and_(MailboxGrant.principal_type == "user", MailboxGrant.principal_id == user_id)]
    if group_ids:
        principals.append(and_(
            MailboxGrant.principal_type == "group",
            MailboxGrant.principal_id.in_(group_ids),
        ))
    grants = session.scalars(
        select(MailboxGrant).where(
            MailboxGrant.tenant_id == tenant_id,
            MailboxGrant.enabled.is_(True),
            MailboxGrant.deleted_at.is_(None),
            or_(*principals),
        )
    ).all()

    access = MailboxAccess()
    for grant in grants:
        if grant.role == "management_tv":
            if grant.can_view_mail:
                access.aggregate_mailbox_ids.add(grant.mailbox_id)
            continue

        permission = access.permissions.setdefault(grant.mailbox_id, {
            "canViewMail": False,
            "canAcknowledge": False,
            "canReopen": False,
            "canExport": False,
            "canConfigure": False,
        })
        access.roles.setdefault(grant.mailbox_id, set()).add(grant.role)
        permission["canViewMail"] |= grant.can_view_mail
        permission["canAcknowledge"] |= grant.can_acknowledge and grant.role in {
            "engineer", "supervisor", "admin",
        }
        permission["canReopen"] |= grant.can_reopen and grant.role in {"supervisor", "admin"}
        permission["canExport"] |= grant.can_export
        permission["canConfigure"] |= grant.can_configure and grant.role == "admin"

    return access


def resolve_effective_mailbox_access(session: Session, user: dict) -> MailboxAccess:
    app_access = resolve_application_access(session, user)
    if not app_access.is_admin_or_super:
        return resolve_mailbox_access(session, user)

    explicit_grants = session.scalars(
        select(MailboxGrant).where(
            MailboxGrant.tenant_id == user["tid"],
            MailboxGrant.principal_type == "user",
            MailboxGrant.principal_id == user["oid"],
            MailboxGrant.deleted_at.is_(None),
        )
    ).all()
    explicit_by_mailbox = {grant.mailbox_id: grant for grant in explicit_grants}

    mailbox_ids = session.scalars(select(Mailbox.id).where(Mailbox.deleted_at.is_(None))).all()
    access = MailboxAccess()
    for mailbox_id in mailbox_ids:
        grant = explicit_by_mailbox.get(mailbox_id)
        if grant is not None:
            if not grant.enabled:
                continue
            if grant.role == "management_tv":
                if grant.can_view_mail:
                    access.aggregate_mailbox_ids.add(mailbox_id)
                continue
            access.permissions[mailbox_id] = {
                "canViewMail": grant.can_view_mail,
                "canAcknowledge": grant.can_acknowledge,
                "canReopen": grant.can_reopen,
                "canExport": grant.can_export,
                "canConfigure": grant.can_configure,
            }
            access.roles[mailbox_id] = {grant.role}
            continue

        access.permissions[mailbox_id] = {
            "canViewMail": True,
            "canAcknowledge": True,
            "canReopen": True,
            "canExport": True,
            "canConfigure": True,
        }
        access.roles[mailbox_id] = {"admin"}
        access.aggregate_mailbox_ids.add(mailbox_id)
    return access
