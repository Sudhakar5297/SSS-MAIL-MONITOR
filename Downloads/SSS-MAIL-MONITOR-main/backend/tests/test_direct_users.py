import os
import unittest
from unittest.mock import patch

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.auth import LOCAL_TENANT_ID
from backend.app.database import Base
from backend.app.main import create_local_user, list_local_users, local_login
from backend.app.models import (
    LocalUser,
    RbacPermission,
    RbacPrincipal,
    RbacRole,
    RbacRolePermission,
    RbacUserRole,
)
from backend.app.schemas import LocalLoginRequest, LocalUserCreateRequest


class DirectUserTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        role = RbacRole(
            id="10000000-0000-4000-8000-000000000001",
            key="engineer",
            name="Engineer",
            description="Engineer access.",
            is_system=True,
            hierarchy_level=40,
        )
        permission = RbacPermission(
            id="permission-rbac",
            key="rbac.manage",
            feature="Access",
            name="Manage access",
            description="Manage access.",
        )
        super_role = RbacRole(
            id="10000000-0000-4000-8000-000000000002",
            key="super_administrator",
            name="Super Administrator",
            description="Full access.",
            is_system=True,
            hierarchy_level=100,
        )
        actor_principal = RbacPrincipal(
            id="principal-actor",
            tenant_id=LOCAL_TENANT_ID,
            principal_id="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            display_name="Local Administrator",
            email="local-dev",
        )
        self.session.add_all([role, super_role, permission, actor_principal])
        self.session.flush()
        self.session.add(RbacRolePermission(
            role_id=role.id,
            permission_id=permission.id,
        ))
        self.session.add(RbacRolePermission(
            role_id=super_role.id,
            permission_id=permission.id,
        ))
        self.session.add(RbacUserRole(
            principal_id=actor_principal.id,
            role_id=super_role.id,
            assigned_by="test",
        ))
        self.session.commit()
        self.environment = patch.dict(os.environ, {
            "APP_ENV": "development",
            "AUTH_MODE": "direct",
            "DIRECT_AUTH_SIGNING_KEY": "a-local-development-signing-key-with-at-least-32-bytes",
        })
        self.environment.start()

    def tearDown(self):
        self.environment.stop()
        self.session.close()
        self.engine.dispose()

    def test_created_direct_user_can_login_and_is_listed(self):
        actor = {
            "tid": LOCAL_TENANT_ID,
            "oid": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
            "preferred_username": "local-dev",
        }
        created = create_local_user(
            LocalUserCreateRequest(
                username="operator.one",
                password="PrivatePassword123!",
                displayName="Operator One",
                roleId="10000000-0000-4000-8000-000000000001",
            ),
            self.session,
            actor,
        )

        response = local_login(
            LocalLoginRequest(
                username="operator.one",
                password="PrivatePassword123!",
            ),
            self.session,
        )

        self.assertEqual(created["username"], "operator.one")
        self.assertEqual(response["user"]["username"], "operator.one")
        self.assertEqual(response["user"]["id"], created["id"])
        listed = list_local_users(self.session, actor)
        self.assertEqual(listed["users"][0]["username"], "operator.one")
        self.assertEqual(listed["users"][0]["roleIds"], ["10000000-0000-4000-8000-000000000001"])
        stored = self.session.scalar(
            select(LocalUser).where(LocalUser.username == "operator.one")
        )
        self.assertNotEqual(stored.password_hash, "PrivatePassword123!")

        principal = self.session.scalar(
            select(RbacPrincipal).where(RbacPrincipal.principal_id == stored.id)
        )
        assignment = self.session.scalar(
            select(RbacUserRole).where(RbacUserRole.principal_id == principal.id)
        )
        self.assertEqual(assignment.role_id, "10000000-0000-4000-8000-000000000001")


if __name__ == "__main__":
    unittest.main()
