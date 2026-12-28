import os
from datetime import datetime, timedelta, timezone
import unittest
from uuid import uuid4

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.authorization import resolve_application_access, resolve_mailbox_access
from backend.app.database import Base
from backend.app.main import _replace_role_permissions, _require_delivery_grant, dashboard, get_mailbox
from backend.app.models import (
    Delivery,
    Mailbox,
    MailboxGrant,
    RbacPermission,
    RbacPrincipal,
    RbacRole,
    RbacRolePermission,
    RbacUserRole,
)
from backend.app.workflow import WorkflowError


TENANT_ID = "11111111-2222-3333-4444-555555555555"
USER_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
GROUP_ID = "99999999-8888-7777-6666-555555555555"


class MailboxAuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.session.add_all([
            Mailbox(
                id="mailbox-a",
                name="Helpdesk A",
                email="helpdesk-a@example.com",
                category="Helpdesk",
                ack_sla_seconds=900,
            ),
            Mailbox(
                id="mailbox-b",
                name="Helpdesk B",
                email="helpdesk-b@example.com",
                category="Helpdesk",
                ack_sla_seconds=900,
            ),
        ])
        self.session.add_all([
            MailboxGrant(
                id=str(uuid4()),
                tenant_id=TENANT_ID,
                principal_type="user",
                principal_id=USER_ID,
                mailbox_id="mailbox-a",
                role="engineer",
                can_view_mail=True,
                can_acknowledge=True,
            ),
            MailboxGrant(
                id=str(uuid4()),
                tenant_id=TENANT_ID,
                principal_type="group",
                principal_id=GROUP_ID,
                mailbox_id="mailbox-b",
                role="supervisor",
                can_view_mail=True,
                can_acknowledge=True,
                can_reopen=True,
            ),
        ])
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_user_and_group_grants_are_limited_to_assigned_mailboxes(self):
        access = resolve_mailbox_access(self.session, {
            "tid": TENANT_ID,
            "oid": USER_ID,
            "groups": [GROUP_ID],
        })

        self.assertEqual(access.view_ids, {"mailbox-a", "mailbox-b"})
        self.assertEqual(access.acknowledge_ids, {"mailbox-a", "mailbox-b"})
        self.assertEqual(access.reopen_ids, {"mailbox-b"})
        self.assertEqual(access.history_own_ids, {"mailbox-a"})
        self.assertEqual(access.history_all_ids, {"mailbox-b"})

    def test_unassigned_user_has_no_mailbox_access(self):
        access = resolve_mailbox_access(self.session, {
            "tid": TENANT_ID,
            "oid": str(uuid4()),
            "groups": [],
        })

        self.assertEqual(access.view_ids, set())
        self.assertEqual(access.acknowledge_ids, set())
        self.assertEqual(access.reopen_ids, set())

    def test_grants_from_another_tenant_do_not_apply(self):
        access = resolve_mailbox_access(self.session, {
            "tid": "22222222-3333-4444-5555-666666666666",
            "oid": USER_ID,
            "groups": [GROUP_ID],
        })

        self.assertEqual(access.view_ids, set())

    def test_tv_grant_is_aggregate_only(self):
        tv_user = str(uuid4())
        self.session.add(MailboxGrant(
            id=str(uuid4()),
            tenant_id=TENANT_ID,
            principal_type="user",
            principal_id=tv_user,
            mailbox_id="mailbox-a",
            role="management_tv",
            can_view_mail=True,
        ))
        self.session.commit()

        access = resolve_mailbox_access(self.session, {
            "tid": TENANT_ID,
            "oid": tv_user,
            "groups": [],
        })

        self.assertEqual(access.view_ids, set())
        self.assertEqual(access.aggregate_mailbox_ids, {"mailbox-a"})

    def test_dashboard_and_mailbox_routes_only_return_explicitly_granted_mailboxes(self):
        user = {"tid": TENANT_ID, "oid": USER_ID}

        result = dashboard(self.session, user)

        self.assertEqual(result["totalMailboxes"], 1)
        self.assertEqual([item["id"] for item in result["mailboxes"]], ["mailbox-a"])
        with self.assertRaises(WorkflowError) as raised:
            get_mailbox("mailbox-b", self.session, user)
        self.assertEqual(raised.exception.status_code, 404)


class ApplicationAuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.permission = RbacPermission(
            id="permission-rbac",
            key="rbac.manage",
            feature="Access",
            name="Manage access",
            description="Manage roles and permissions.",
        )
        self.role = RbacRole(
            id="role-admin",
            key="administrator",
            name="Administrator",
            description="Full access.",
            is_system=True,
            hierarchy_level=80,
        )
        self.principal = RbacPrincipal(
            id="principal-row",
            tenant_id=TENANT_ID,
            principal_id=USER_ID,
            display_name="Test Administrator",
            email="admin@example.com",
        )
        self.session.add_all([
            self.permission,
            self.role,
            self.principal,
            RbacRolePermission(
                role_id=self.role.id,
                permission_id=self.permission.id,
            ),
            RbacUserRole(
                principal_id=self.principal.id,
                role_id=self.role.id,
                assigned_by="test",
            ),
        ])
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_application_permission_is_resolved_from_assigned_role(self):
        access = resolve_application_access(self.session, {
            "tid": TENANT_ID,
            "oid": USER_ID,
        })

        self.assertTrue(access.can("rbac.manage"))
        self.assertFalse(access.can("settings.configure"))

    def test_application_permission_is_limited_to_the_current_tenant(self):
        access = resolve_application_access(self.session, {
            "tid": "22222222-3333-4444-5555-666666666666",
            "oid": USER_ID,
        })

        self.assertFalse(access.can("rbac.manage"))

    def test_administrator_cannot_control_super_administrator(self):
        access = resolve_application_access(self.session, {
            "tid": TENANT_ID,
            "oid": USER_ID,
        })

        self.assertFalse(access.can_manage_role(100))
        self.assertTrue(access.can_manage_role(60))

    def test_super_administrator_controls_every_role(self):
        super_role = RbacRole(
            id="role-super",
            key="super_administrator",
            name="Super Administrator",
            description="Top-level access.",
            is_system=True,
            hierarchy_level=100,
        )
        self.session.add(super_role)
        self.session.flush()
        self.session.add(RbacRolePermission(
            role_id=super_role.id,
            permission_id=self.permission.id,
        ))
        self.session.add(RbacUserRole(
            principal_id=self.principal.id,
            role_id=super_role.id,
            assigned_by="test",
        ))
        self.session.commit()

        access = resolve_application_access(self.session, {
            "tid": TENANT_ID,
            "oid": USER_ID,
        })

        self.assertTrue(access.is_super_administrator)
        self.assertTrue(access.can_manage_role(100))
        self.assertTrue(access.can_manage_role(80))

    def test_system_role_permissions_can_be_changed_by_an_authorized_caller(self):
        additional = RbacPermission(
            id="permission-settings",
            key="settings.configure",
            feature="Settings",
            name="Configure settings",
            description="Configure application settings.",
        )
        self.session.add(additional)
        self.session.commit()

        _replace_role_permissions(
            self.session,
            self.role.id,
            ["rbac.manage", "settings.configure"],
        )
        self.session.commit()

        role_keys = self.session.scalars(
            select(RbacPermission.key)
            .join(RbacRolePermission, RbacRolePermission.permission_id == RbacPermission.id)
            .where(RbacRolePermission.role_id == self.role.id)
            .order_by(RbacPermission.key)
        ).all()
        self.assertEqual(role_keys, ["rbac.manage", "settings.configure"])

    def test_delivery_action_grants_require_both_mailbox_view_and_action_scope(self):
        now = datetime.now(timezone.utc)
        self.session.add(Delivery(
            id="delivery-b",
            mailbox_id="mailbox-b",
            subject="Private mailbox item",
            sender_name="Sender",
            sender_address="sender@example.com",
            received_at=now,
            captured_at=now,
            due_at=now + timedelta(minutes=15),
            status="pending",
        ))
        self.session.commit()

        with self.assertRaises(WorkflowError) as raised:
            _require_delivery_grant(
                self.session,
                "delivery-b",
                {"mailbox-a"},
                {"mailbox-b"},
            )
        self.assertEqual(raised.exception.status_code, 404)
        with self.assertRaises(WorkflowError) as raised:
            _require_delivery_grant(
                self.session,
                "delivery-b",
                {"mailbox-b"},
                {"mailbox-a"},
            )
        self.assertEqual(raised.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
