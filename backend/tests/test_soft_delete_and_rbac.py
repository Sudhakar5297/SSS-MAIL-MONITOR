import os
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.auth import LOCAL_TENANT_ID
from backend.app.database import Base
from backend.app.main import (
    create_local_user,
    create_rbac_role,
    delete_connector_mailbox,
    delete_local_user,
    delete_rbac_role,
    list_local_users,
    rbac_catalog,
    restore_local_user,
    update_connector_mailbox,
    update_local_user,
    update_rbac_role,
)
from backend.app.models import (
    LocalUser,
    Mailbox,
    RbacPermission,
    RbacPrincipal,
    RbacRole,
    RbacRolePermission,
    RbacUserRole,
)
from backend.app.schemas import (
    ConnectorMailboxUpdateRequest,
    LocalUserCreateRequest,
    LocalUserUpdateRequest,
    RoleCreateRequest,
    RoleUpdateRequest,
)
from backend.app.workflow import WorkflowError


class SoftDeleteAndRbacTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)

        perm_rbac = RbacPermission(id="p-rbac", key="rbac.manage", feature="Access", name="Manage access", description="Manage access")
        perm_conn = RbacPermission(id="p-conn", key="connector.configure", feature="Connector", name="Configure connector", description="Configure connector")
        perm_view = RbacPermission(id="p-view", key="dashboard.view", feature="Dashboard", name="View dashboard", description="View dashboard")

        super_role = RbacRole(id="r-super", key="super_administrator", name="Super Administrator", description="Super", is_system=True, hierarchy_level=100)
        sup_role = RbacRole(id="r-sup", key="supervisor", name="Supervisor", description="Supervisor", is_system=True, hierarchy_level=60)
        eng_role = RbacRole(id="10000000-0000-4000-8000-000000000003", key="engineer", name="Engineer", description="Engineer", is_system=True, hierarchy_level=40)

        super_principal = RbacPrincipal(id="pr-super", tenant_id=LOCAL_TENANT_ID, principal_id="11111111-1111-1111-1111-111111111111", display_name="Super Admin", email="super@example.com")
        sup_principal = RbacPrincipal(id="pr-sup", tenant_id=LOCAL_TENANT_ID, principal_id="22222222-2222-2222-2222-222222222222", display_name="Supervisor", email="sup@example.com")

        self.session.add_all([perm_rbac, perm_conn, perm_view, super_role, sup_role, eng_role, super_principal, sup_principal])
        self.session.flush()
        self.session.add_all([
            RbacRolePermission(role_id=super_role.id, permission_id=perm_rbac.id),
            RbacRolePermission(role_id=super_role.id, permission_id=perm_conn.id),
            RbacRolePermission(role_id=sup_role.id, permission_id=perm_rbac.id),
            RbacRolePermission(role_id=sup_role.id, permission_id=perm_conn.id),
            RbacUserRole(principal_id=super_principal.id, role_id=super_role.id, assigned_by="test"),
            RbacUserRole(principal_id=sup_principal.id, role_id=sup_role.id, assigned_by="test"),
        ])
        self.session.commit()

        self.super_actor = {"tid": LOCAL_TENANT_ID, "oid": "11111111-1111-1111-1111-111111111111", "preferred_username": "super@example.com"}
        self.sup_actor = {"tid": LOCAL_TENANT_ID, "oid": "22222222-2222-2222-2222-222222222222", "preferred_username": "sup@example.com"}
        self.env = patch.dict(os.environ, {"APP_ENV": "development", "AUTH_MODE": "direct", "DIRECT_AUTH_SIGNING_KEY": "a-local-development-signing-key-with-at-least-32-bytes"})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.session.close()
        self.engine.dispose()

    def test_role_edit_soft_delete_and_permanent_delete_rules(self):
        created = create_rbac_role(
            RoleCreateRequest(name="Triage Lead", description="Initial", permissionKeys=["dashboard.view"]),
            self.session,
            self.super_actor,
        )
        updated = update_rbac_role(
            created["id"],
            RoleUpdateRequest(name="Triage Lead v2", description="Updated", permissionKeys=["dashboard.view", "connector.configure"]),
            self.session,
            self.super_actor,
        )
        self.assertEqual(updated["name"], "Triage Lead v2")

        # Supervisor cannot permanently delete
        with self.assertRaises(WorkflowError) as ctx:
            delete_rbac_role(created["id"], self.session, self.sup_actor, permanent=True)
        self.assertEqual(ctx.exception.code, "permanent_delete_denied")

        # Soft delete hides from default catalog
        delete_rbac_role(created["id"], self.session, self.sup_actor, permanent=False)
        catalog = rbac_catalog(self.session, self.super_actor, include_deleted=False)
        self.assertFalse(any(r["id"] == created["id"] for r in catalog["roles"]))

        # Super Admin can permanently delete
        perm_res = delete_rbac_role(created["id"], self.session, self.super_actor, permanent=True)
        self.assertTrue(perm_res["permanent"])

    def test_user_edit_soft_delete_restore_and_permanent_delete(self):
        created = create_local_user(
            LocalUserCreateRequest(username="ops.user", password="Password123!", displayName="Ops User", roleId="10000000-0000-4000-8000-000000000003"),
            self.session,
            self.super_actor,
        )
        update_local_user(created["id"], LocalUserUpdateRequest(displayName="Ops User Edited", enabled=True), self.session, self.super_actor)
        self.assertEqual(self.session.get(LocalUser, created["id"]).display_name, "Ops User Edited")

        # Soft delete
        delete_local_user(created["id"], self.session, self.sup_actor, permanent=False)
        listed = list_local_users(self.session, self.super_actor, include_deleted=False)
        self.assertEqual(len(listed["users"]), 0)

        # Supervisor cannot permanent delete
        with self.assertRaises(WorkflowError) as ctx:
            delete_local_user(created["id"], self.session, self.sup_actor, permanent=True)
        self.assertEqual(ctx.exception.code, "permanent_delete_denied")

        # Restore works for Super Admin
        restore_local_user(created["id"], self.session, self.super_actor)
        listed_restored = list_local_users(self.session, self.super_actor, include_deleted=False)
        self.assertEqual(len(listed_restored["users"]), 1)

        # Permanent delete works for Super Admin
        delete_local_user(created["id"], self.session, self.super_actor, permanent=True)
        self.assertIsNone(self.session.get(LocalUser, created["id"]))

    def test_mailbox_edit_and_soft_delete(self):
        mailbox = Mailbox(id="mb-1", name="Support", email="support@example.com", category="Helpdesk")
        self.session.add(mailbox)
        self.session.commit()

        update_connector_mailbox("mb-1", ConnectorMailboxUpdateRequest(name="Support SG", acknowledgementMinutes=10), self.session, self.super_actor)
        self.assertEqual(self.session.get(Mailbox, "mb-1").ack_sla_seconds, 600)

        with self.assertRaises(WorkflowError) as ctx:
            delete_connector_mailbox("mb-1", self.session, self.sup_actor, permanent=True)
        self.assertEqual(ctx.exception.code, "permanent_delete_denied")

        delete_connector_mailbox("mb-1", self.session, self.sup_actor, permanent=False)
        self.assertIsNotNone(self.session.get(Mailbox, "mb-1").deleted_at)
