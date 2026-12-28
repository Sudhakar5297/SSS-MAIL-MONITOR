import os
import unittest

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.database import Base
from backend.app.main import get_application_settings, update_application_settings
from backend.app.models import (
    ApplicationSetting,
    RbacPermission,
    RbacPrincipal,
    RbacRole,
    RbacRolePermission,
    RbacUserRole,
)
from backend.app.schemas import ApplicationSettingsRequest


TENANT_ID = "11111111-2222-3333-4444-555555555555"
USER_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"


class ApplicationSettingsTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.user = {
            "tid": TENANT_ID,
            "oid": USER_ID,
            "preferred_username": "settings.admin",
        }
        permission_keys = ("settings.view", "settings.configure")
        permissions = [
            RbacPermission(
                id=f"permission-{key}",
                key=key,
                feature="Settings",
                name=key,
                description=key,
            )
            for key in permission_keys
        ]
        role = RbacRole(
            id="role-admin",
            key="administrator",
            name="Administrator",
            description="Full access.",
            is_system=True,
        )
        principal = RbacPrincipal(
            id="principal-row",
            tenant_id=TENANT_ID,
            principal_id=USER_ID,
            display_name="Settings Admin",
            email="settings.admin@example.com",
        )
        self.session.add_all([*permissions, role, principal])
        self.session.flush()
        self.session.add_all([
            RbacRolePermission(role_id=role.id, permission_id=permission.id)
            for permission in permissions
        ])
        self.session.add(RbacUserRole(
            principal_id=principal.id,
            role_id=role.id,
            assigned_by="test",
        ))
        self.session.add_all([
            ApplicationSetting(
                key="policy.reporting_timezone",
                value={"type": "text", "value": "UTC"},
                updated_by="migration",
            ),
            ApplicationSetting(
                key="policy.acknowledgement_minutes",
                value={"type": "integer", "value": 5},
                updated_by="migration",
            ),
        ])
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_settings_read_and_update_are_database_backed(self):
        response = get_application_settings(self.session, self.user)

        self.assertTrue(response["canConfigure"])
        self.assertEqual(response["settings"]["policy.reporting_timezone"], "UTC")

        updated = update_application_settings(
            ApplicationSettingsRequest(settings={
                "policy.reporting_timezone": "Asia/Singapore",
                "policy.acknowledgement_minutes": 10,
            }),
            self.session,
            self.user,
        )

        self.assertEqual(updated["settings"]["policy.reporting_timezone"], "Asia/Singapore")
        self.assertEqual(updated["settings"]["policy.acknowledgement_minutes"], 10)
        rows = self.session.scalars(
            select(ApplicationSetting).where(
                ApplicationSetting.key.in_((
                    "policy.reporting_timezone",
                    "policy.acknowledgement_minutes",
                ))
            )
        ).all()
        self.assertEqual(
            {row.key: row.value["value"] for row in rows},
            {
                "policy.reporting_timezone": "Asia/Singapore",
                "policy.acknowledgement_minutes": 10,
            },
        )


if __name__ == "__main__":
    unittest.main()
