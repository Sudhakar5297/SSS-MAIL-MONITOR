import os
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.auth import LOCAL_TENANT_ID
from backend.app.database import Base
from backend.app.main import configure_connector_mailbox, connector_status, delete_connector_mailbox
from backend.app.models import AlertSchedule, AuditEvent, Delivery, GraphSyncCursor, Mailbox, MailboxGrant
from backend.app.schemas import ConnectorMailboxRequest
from backend.app.workflow import WorkflowError


class ConnectorMailboxTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.user = {"tid": LOCAL_TENANT_ID, "oid": "local-user-id"}

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def request(self):
        return ConnectorMailboxRequest(
            name="Helpdesk",
            email="saravanan@sysnetsystem.in",
            category="Helpdesk",
            folderId="inbox",
            folderName="Inbox",
            initialSyncFrom="2026-12-22T00:00:00Z",
        )

    def create_mailbox(self):
        mailbox = Mailbox(
            id="existing-mailbox",
            name="saravanan",
            email="saravanan@sysnetsystem.in",
            category="operations",
            provider="microsoft365",
            enabled=True,
            health_status="not_configured",
            ack_sla_seconds=900,
            supervisor_alert_seconds=600,
            alert_repeat_seconds=300,
        )
        self.session.add(mailbox)
        self.session.commit()
        return mailbox

    def configure(self, body):
        with (
            patch("backend.app.main._require_application_permission"),
            patch("backend.app.main._graph_settings_from_worker"),
            patch("backend.app.main.GraphClient") as graph_client,
        ):
            graph_client.return_value.test_mailbox_access.return_value = {
                "folderId": "inbox",
                "folderName": "Inbox",
                "messageReadAccess": True,
            }
            return configure_connector_mailbox(body, self.session, self.user)

    def test_adds_sync_cursor_to_existing_mailbox_without_changing_policy(self):
        mailbox = self.create_mailbox()

        result = self.configure(self.request())

        self.assertEqual(result["id"], mailbox.id)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(Mailbox)), 1)
        cursor = self.session.scalar(select(GraphSyncCursor))
        self.assertEqual(cursor.mailbox_id, mailbox.id)
        self.assertEqual(cursor.folder_id, "inbox")
        self.assertEqual(
            cursor.initial_sync_from,
            datetime(2026, 12, 22, tzinfo=timezone.utc),
        )
        self.assertEqual(mailbox.category, "operations")
        self.assertEqual(mailbox.ack_sla_seconds, 900)
        grant = self.session.scalar(select(MailboxGrant))
        self.assertEqual(grant.mailbox_id, mailbox.id)
        self.assertEqual(grant.principal_id, self.user["oid"])

    def test_rejects_duplicate_mailbox_folder_cursor(self):
        mailbox = self.create_mailbox()
        self.session.add(GraphSyncCursor(
            id="existing-cursor",
            mailbox_id=mailbox.id,
            folder_id="inbox",
            folder_name="Inbox",
            initial_sync_from=datetime(2026, 12, 22, tzinfo=timezone.utc),
            enabled=True,
        ))
        self.session.commit()

        with self.assertRaises(WorkflowError):
            self.configure(self.request())

        self.assertEqual(self.session.scalar(select(func.count()).select_from(GraphSyncCursor)), 1)

    def test_deletes_mailbox_and_dependent_records(self):
        mailbox = self.create_mailbox()
        self.session.add(GraphSyncCursor(
            id="cursor-to-delete",
            mailbox_id=mailbox.id,
            folder_id="inbox",
            folder_name="Inbox",
            initial_sync_from=datetime(2026, 12, 22, tzinfo=timezone.utc),
            enabled=True,
        ))
        self.session.add(MailboxGrant(
            id="grant-to-delete",
            tenant_id=LOCAL_TENANT_ID,
            principal_type="user",
            principal_id=self.user["oid"],
            mailbox_id=mailbox.id,
            role="admin",
            enabled=True,
        ))
        delivery = Delivery(
            id="delivery-to-delete",
            mailbox_id=mailbox.id,
            provider_message_id="msg-1",
            subject="Test",
            sender_name="Sender",
            sender_address="sender@example.com",
            received_at=datetime(2026, 12, 22, tzinfo=timezone.utc),
            captured_at=datetime(2026, 12, 22, tzinfo=timezone.utc),
            due_at=datetime(2026, 12, 22, 0, 15, tzinfo=timezone.utc),
            alert_due_at=datetime(2026, 12, 22, 0, 10, tzinfo=timezone.utc),
            alert_repeat_seconds=300,
            status="pending",
            version=1,
            reopen_cycle=0,
            is_read=False,
        )
        self.session.add(delivery)
        self.session.add(AlertSchedule(
            id="alert-to-delete",
            delivery_id=delivery.id,
            due_at=datetime(2026, 12, 22, 0, 10, tzinfo=timezone.utc),
            next_attempt_at=datetime(2026, 12, 22, 0, 10, tzinfo=timezone.utc),
            status="pending",
        ))
        self.session.add(AuditEvent(
            id="audit-to-delete",
            delivery_id=delivery.id,
            event_type="delivery_received",
            actor_id="system",
            actor="system",
            old_state="none",
            new_state="pending",
            event_data={},
        ))
        self.session.commit()

        with patch("backend.app.main._require_application_permission"):
            soft_result = delete_connector_mailbox(mailbox.id, self.session, self.user)

        self.assertEqual(soft_result, {"id": mailbox.id, "removed": True, "permanent": False})
        self.assertIsNotNone(self.session.get(Mailbox, mailbox.id).deleted_at)

        with (
            patch("backend.app.main._require_application_permission"),
            patch("backend.app.main._require_permanent_delete_access"),
        ):
            result = delete_connector_mailbox(mailbox.id, self.session, self.user, permanent=True)

        self.assertEqual(result, {"id": mailbox.id, "removed": True, "permanent": True})
        self.assertEqual(self.session.scalar(select(func.count()).select_from(Mailbox)), 0)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(GraphSyncCursor)), 0)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(MailboxGrant)), 0)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(Delivery)), 0)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(AlertSchedule)), 0)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(AuditEvent)), 0)

    def test_connector_status_groups_subfolders_per_mailbox(self):
        mailbox = self.create_mailbox()
        self.session.add_all([
            GraphSyncCursor(
                id="c-root",
                mailbox_id=mailbox.id,
                folder_id="inbox",
                folder_name="Inbox",
                initial_sync_from=datetime(2026, 12, 22, tzinfo=timezone.utc),
                enabled=True,
                include_subfolders=True,
            ),
            GraphSyncCursor(
                id="c-sub",
                mailbox_id=mailbox.id,
                folder_id="sub-1",
                folder_name="Urgent",
                initial_sync_from=datetime(2026, 12, 22, tzinfo=timezone.utc),
                enabled=True,
                include_subfolders=False,
            ),
        ])
        self.session.commit()

        with patch("backend.app.main._require_application_permission") as mock_perm:
            mock_perm.return_value.is_admin_or_super = True
            status = connector_status(self.session, self.user)

        self.assertEqual(len(status["mailboxes"]), 1)
        self.assertTrue(status["mailboxes"][0]["includeSubfolders"])
        self.assertEqual(status["mailboxes"][0]["subfolderCount"], 1)


if __name__ == "__main__":
    unittest.main()
