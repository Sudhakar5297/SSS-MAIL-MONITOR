import os
import unittest
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.database import Base
from backend.app.graph_sync import GraphClient, GraphSettings, GraphSyncError, discover_subfolder_cursors, reconcile_mailbox_deliveries, sync_folder
from backend.app.models import AlertSchedule, AuditEvent, Delivery, GraphSyncCursor, Mailbox, OutboxEvent


class FakeGraphClient:
    def __init__(self, pages, message_details=None):
        self.pages = pages
        self.requested = []
        self.message_details = message_details or {}
        self.requested_message_details = []

    def delta_pages(self, mailbox_email, folder_id, delta_link, initial_sync_from):
        self.requested.append((mailbox_email, folder_id, delta_link, initial_sync_from))
        yield from self.pages

    def get_message(self, mailbox_email, provider_message_id):
        self.requested_message_details.append((mailbox_email, provider_message_id))
        return self.message_details[provider_message_id]


class GraphSyncTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.mailbox = Mailbox(
            id="mb-1",
            name="Helpdesk",
            email="helpdesk@example.com",
            category="Helpdesk",
            ack_sla_seconds=900,
        )
        self.cursor = GraphSyncCursor(
            id="cursor-1",
            mailbox=self.mailbox,
            folder_id="inbox",
            folder_name="Inbox",
            initial_sync_from=datetime(2026, 12, 1, tzinfo=timezone.utc),
        )
        self.session.add(self.cursor)
        self.session.commit()
        self.received_at = datetime(2026, 12, 17, 8, 0, tzinfo=timezone.utc)
        self.now = self.received_at + timedelta(minutes=5)

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def message(self, **overrides):
        message = {
            "id": "graph-message-1",
            "subject": "VPN access",
            "from": {"emailAddress": {"name": "Alex", "address": "alex@example.com"}},
            "receivedDateTime": self.received_at.isoformat(),
            "isRead": False,
            "webLink": "https://outlook.office.com/mail/deeplink/graph-message-1",
        }
        return {**message, **overrides}

    def test_ingests_metadata_and_keeps_read_state_separate_from_acknowledgement(self):
        client = FakeGraphClient([(
            [self.message()],
            None,
            "https://graph.microsoft.com/v1.0/delta?token=first",
        )])

        inserted = sync_folder(self.session, client, self.cursor, now=self.now)

        delivery = self.session.scalar(select(Delivery))
        self.assertEqual(inserted, 1)
        self.assertEqual(delivery.status, "pending")
        self.assertFalse(delivery.is_read)
        self.assertEqual(delivery.received_at, self.received_at)
        self.assertEqual(delivery.due_at, self.received_at + timedelta(minutes=15))
        self.assertEqual(self.cursor.delta_link, "https://graph.microsoft.com/v1.0/delta?token=first")
        self.assertEqual(self.mailbox.health_status, "healthy")
        self.assertEqual(self.session.scalar(select(func.count()).select_from(AuditEvent)), 1)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(OutboxEvent)), 1)
        alert = self.session.scalar(select(AlertSchedule))
        self.assertEqual(alert.due_at, self.received_at + timedelta(minutes=10))

    def test_delta_replay_updates_metadata_without_duplicate_delivery_or_acknowledgement(self):
        initial = FakeGraphClient([(
            [self.message()],
            None,
            "https://graph.microsoft.com/v1.0/delta?token=first",
        )])
        sync_folder(self.session, initial, self.cursor, now=self.now)
        changed = FakeGraphClient([(
            [
                {"id": "graph-message-1", "isRead": True, "subject": "VPN access updated"},
                {"id": "graph-message-removed", "@removed": {"reason": "deleted"}},
            ],
            None,
            "https://graph.microsoft.com/v1.0/delta?token=second",
        )])

        inserted = sync_folder(self.session, changed, self.cursor, now=self.now)

        delivery = self.session.scalar(select(Delivery))
        self.assertEqual(inserted, 0)
        self.assertTrue(delivery.is_read)
        self.assertEqual(delivery.subject, "VPN access updated")
        self.assertEqual(delivery.received_at, self.received_at)
        self.assertEqual(delivery.sender_address, "alex@example.com")
        self.assertEqual(delivery.status, "pending")
        self.assertEqual(self.session.scalar(select(func.count()).select_from(Delivery)), 1)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(AuditEvent)), 1)
        self.assertEqual(changed.requested_message_details, [])
        self.assertEqual(changed.requested, [(
            "helpdesk@example.com",
            "inbox",
            "https://graph.microsoft.com/v1.0/delta?token=first",
            datetime(2026, 12, 1, tzinfo=timezone.utc),
        )])

    def test_hydrates_new_delta_message_when_received_time_is_missing(self):
        message_id = "graph-message-2"
        client = FakeGraphClient(
            [(
                [{"id": message_id, "isRead": False}],
                None,
                "https://graph.microsoft.com/v1.0/delta?token=first",
            )],
            {message_id: self.message(id=message_id)},
        )

        inserted = sync_folder(self.session, client, self.cursor, now=self.now)

        delivery = self.session.scalar(
            select(Delivery).where(Delivery.provider_message_id == message_id)
        )
        self.assertEqual(inserted, 1)
        self.assertEqual(delivery.received_at, self.received_at)
        self.assertEqual(delivery.subject, "VPN access")
        self.assertEqual(client.requested_message_details, [
            ("helpdesk@example.com", message_id),
        ])

    def test_duplicate_provider_ids_in_a_delta_page_create_one_delivery(self):
        client = FakeGraphClient([(
            [self.message(), self.message(isRead=True)],
            None,
            "https://graph.microsoft.com/v1.0/delta?token=first",
        )])

        inserted = sync_folder(self.session, client, self.cursor, now=self.now)

        delivery = self.session.scalar(select(Delivery))
        self.assertEqual(inserted, 1)
        self.assertTrue(delivery.is_read)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(Delivery)), 1)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(AuditEvent)), 1)

    def test_graph_continuation_urls_must_remain_on_the_graph_v1_endpoint(self):
        with self.assertRaises(GraphSyncError):
            GraphClient._validate_graph_url("https://attacker.example/v1.0/messages")
        with self.assertRaises(GraphSyncError):
            GraphClient._validate_graph_url("https://graph.microsoft.com.evil.example/v1.0/messages")
        GraphClient._validate_graph_url("https://graph.microsoft.com/v1.0/messages?$skiptoken=opaque")

    def test_initial_delta_selects_only_approved_metadata(self):
        client = GraphClient(GraphSettings("tenant", "client", "secret", 60))
        client._get_token = lambda: "token"
        request_urls = []
        requests = []

        def fake_read_json(request, retry):
            request_urls.append(request.full_url)
            requests.append(request)
            return {
                "value": [],
                "@odata.deltaLink": "https://graph.microsoft.com/v1.0/delta?token=first",
            }

        client._read_json = fake_read_json
        list(client.delta_pages(
            "helpdesk@example.com",
            "inbox",
            None,
            datetime(2026, 12, 1, tzinfo=timezone.utc),
        ))

        query = parse_qs(urlsplit(request_urls[0]).query)
        self.assertEqual(query["$select"], ["id,subject,from,toRecipients,ccRecipients,receivedDateTime,isRead,webLink"])
        self.assertEqual(query["$filter"], ["receivedDateTime ge 2026-12-01T00:00:00Z"])
        self.assertNotIn("body", query["$select"][0])
        self.assertEqual(requests[0].get_header("Prefer"), 'IdType="ImmutableId", odata.maxpagesize=100')
        self.assertEqual(requests[0].get_header("Authorization"), "Bearer token")

    def test_mailbox_access_test_reads_folder_and_delta_feed(self):
        client = GraphClient(GraphSettings("tenant", "client", "secret", 60))
        client._get_token = lambda: "token"
        requested = []

        def fake_read_json(request, retry):
            requested.append(request.full_url)
            if "/mailFolders/inbox" in request.full_url and "/messages/delta" not in request.full_url:
                return {"id": "inbox", "displayName": "Inbox"}
            return {"value": [], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/delta?token=test"}

        client._read_json = fake_read_json

        result = client.test_mailbox_access("helpdesk@example.com", "inbox")

        self.assertTrue(result["messageReadAccess"])
        self.assertEqual(result["folderId"], "inbox")
        self.assertEqual(len(requested), 2)
        self.assertIn("/mailFolders/inbox/messages/delta?", requested[1])

    def test_skips_draft_message_without_received_date_time(self):
        draft_id = "graph-draft-1"
        client = FakeGraphClient(
            [(
                [{"id": draft_id, "subject": "Draft reply"}, self.message()],
                None,
                "https://graph.microsoft.com/v1.0/delta?token=first",
            )],
            {
                draft_id: {
                    "id": draft_id,
                    "subject": "Draft reply",
                    "receivedDateTime": None,
                    "isDraft": True,
                }
            },
        )

        inserted = sync_folder(self.session, client, self.cursor, now=self.now)

        self.assertEqual(inserted, 1)
        self.assertEqual(self.mailbox.health_status, "healthy")
        self.assertEqual(self.cursor.delta_link, "https://graph.microsoft.com/v1.0/delta?token=first")
        self.assertEqual(self.session.scalar(select(func.count()).select_from(Delivery)), 1)

    def test_falls_back_to_secondary_timestamp_or_sync_time_when_received_time_is_null(self):
        sent_msg_id = "graph-sent-fallback"
        no_ts_msg_id = "graph-sync-fallback"
        sent_at = datetime(2026, 12, 17, 7, 30, tzinfo=timezone.utc)
        client = FakeGraphClient(
            [(
                [
                    {"id": sent_msg_id, "receivedDateTime": None},
                    {"id": no_ts_msg_id, "receivedDateTime": None},
                ],
                None,
                "https://graph.microsoft.com/v1.0/delta?token=first",
            )],
            {
                sent_msg_id: {
                    "id": sent_msg_id,
                    "subject": "Fallback sent time",
                    "from": {"emailAddress": {"name": None, "address": None}},
                    "receivedDateTime": None,
                    "sentDateTime": sent_at.isoformat(),
                    "isRead": None,
                },
                no_ts_msg_id: {
                    "id": no_ts_msg_id,
                    "subject": "Fallback sync time",
                    "receivedDateTime": None,
                },
            },
        )

        inserted = sync_folder(self.session, client, self.cursor, now=self.now)

        self.assertEqual(inserted, 2)
        self.assertEqual(self.mailbox.health_status, "healthy")
        sent_delivery = self.session.scalar(
            select(Delivery).where(Delivery.provider_message_id == sent_msg_id)
        )
        sync_delivery = self.session.scalar(
            select(Delivery).where(Delivery.provider_message_id == no_ts_msg_id)
        )
        self.assertEqual(sent_delivery.received_at, sent_at)
        self.assertEqual(sent_delivery.sender_name, "")
        self.assertEqual(sent_delivery.sender_address, "")
        self.assertFalse(sent_delivery.is_read)
        self.assertEqual(sync_delivery.received_at, self.now)

    def test_discovers_and_creates_subfolder_cursors_without_duplicates(self):
        self.cursor.include_subfolders = True
        self.session.commit()

        class SubfolderClient(FakeGraphClient):
            def list_child_folders(self, _mailbox_email, _folder_id):
                return [
                    {"id": "sub-1", "displayName": "Urgent"},
                    {"id": "sub-2", "displayName": "Urgent/Tier2"},
                ]

        client = SubfolderClient([])
        created = discover_subfolder_cursors(self.session, client, self.cursor)
        self.assertEqual(len(created), 2)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(GraphSyncCursor)), 3)

        # Second discovery run should not create duplicates
        created_again = discover_subfolder_cursors(self.session, client, self.cursor)
        self.assertEqual(len(created_again), 0)
        self.assertEqual(self.session.scalar(select(func.count()).select_from(GraphSyncCursor)), 3)

    def test_removed_message_is_soft_deleted_and_folder_name_saved(self):
        initial = FakeGraphClient([(
            [self.message()],
            None,
            "https://graph.microsoft.com/v1.0/delta?token=first",
        )])
        sync_folder(self.session, initial, self.cursor, now=self.now)
        delivery = self.session.scalar(select(Delivery))
        self.assertEqual(delivery.folder_name, "Inbox")
        self.assertIsNone(delivery.deleted_at)

        removed = FakeGraphClient([(
            [{"id": "graph-message-1", "@removed": {"reason": "deleted"}}],
            None,
            "https://graph.microsoft.com/v1.0/delta?token=second",
        )])
        sync_folder(self.session, removed, self.cursor, now=self.now + timedelta(minutes=2))
        self.session.refresh(delivery)
        self.assertIsNotNone(delivery.deleted_at)
        self.assertEqual(delivery.deleted_by, "mailbox_sync_removed")

    def test_reconcile_updates_folder_name_and_soft_deletes_missing_emails(self):
        d1 = Delivery(
            id="del-keep",
            mailbox_id=self.mailbox.id,
            provider_message_id="msg-keep",
            subject="Moved to Urgent",
            sender_name="Alex",
            sender_address="alex@example.com",
            received_at=self.received_at,
            due_at=self.received_at + timedelta(minutes=20),
            status="pending",
            folder_name="Inbox",
        )
        d2 = Delivery(
            id="del-gone",
            mailbox_id=self.mailbox.id,
            provider_message_id="msg-gone",
            subject="Deleted in Outlook",
            sender_name="Alex",
            sender_address="alex@example.com",
            received_at=self.received_at,
            due_at=self.received_at + timedelta(minutes=20),
            status="pending",
            folder_name="Inbox",
        )
        sub_cursor = GraphSyncCursor(
            id="cursor-sub",
            mailbox=self.mailbox,
            folder_id="sub-urgent",
            folder_name="Urgent",
            initial_sync_from=datetime(2026, 12, 1, tzinfo=timezone.utc),
            enabled=True,
        )
        self.session.add_all([d1, d2, sub_cursor])
        self.session.commit()

        class ReconcileClient(FakeGraphClient):
            def list_folder_message_ids(self, _email, folder_id, _since=None):
                if folder_id == "sub-urgent":
                    return {"msg-keep"}
                return set()

        result = reconcile_mailbox_deliveries(self.session, ReconcileClient([]), self.mailbox.id, now=self.now)
        self.assertEqual(result, {"updatedFolders": 1, "softDeleted": 1})
        self.session.refresh(d1)
        self.session.refresh(d2)
        self.assertEqual(d1.folder_name, "Urgent")
        self.assertIsNone(d1.deleted_at)
        self.assertIsNotNone(d2.deleted_at)
        self.assertEqual(d2.deleted_by, "mailbox_sync_reconciled")

    def test_read_json_surfaces_graph_http_400_error_detail(self):
        import io
        from urllib.error import HTTPError
        from urllib.request import Request
        from unittest.mock import patch

        client = GraphClient(GraphSettings(
            tenant_id="tenant-id",
            client_id="client-id",
            client_secret="client-secret",
            interval_seconds=15,
        ))
        err_body = b'{"error": {"code": "BadRequest", "message": "The query parameter \'$top\' is not supported."}}'
        http_error = HTTPError(
            url="https://graph.microsoft.com/v1.0/users/test/mailFolders/inbox/messages/delta",
            code=400,
            msg="Bad Request",
            hdrs={},
            fp=io.BytesIO(err_body),
        )
        with patch("backend.app.graph_sync.urlopen", side_effect=http_error):
            with self.assertRaises(GraphSyncError) as ctx:
                client._read_json(Request("https://graph.microsoft.com/v1.0/users/test"), retry=False)
        self.assertIn("HTTP 400", str(ctx.exception))
        self.assertIn("BadRequest", str(ctx.exception))
        self.assertIn("$top", str(ctx.exception))

    def test_mailbox_access_uses_delta_without_top_param(self):
        from unittest.mock import patch

        client = GraphClient(GraphSettings(
            tenant_id="tenant-id",
            client_id="client-id",
            client_secret="client-secret",
            interval_seconds=15,
        ))
        client._token = "tok"
        client._token_expiry = float("inf")
        seen_urls = []

        def fake_read_json(request, retry=True):
            seen_urls.append(request.full_url)
            if request.full_url.endswith("/messages/delta?$select=id"):
                return {"value": []}
            return {"id": "inbox", "displayName": "Inbox"}

        with patch.object(client, "_read_json", side_effect=fake_read_json):
            res = client.test_mailbox_access("user@example.com", "inbox")
        self.assertEqual(res["folderId"], "inbox")
        self.assertEqual(len(seen_urls), 2)
        self.assertNotIn("$top", seen_urls[1])

    def test_send_reply_falls_back_to_sendmail_on_403_draft_permission(self):
        from unittest.mock import patch

        client = GraphClient(GraphSettings(
            tenant_id="tenant-id",
            client_id="client-id",
            client_secret="client-secret",
            interval_seconds=15,
        ))
        calls = []

        def fake_send_json(url, method, payload=None, *, allow_empty=False):
            calls.append((url, method, payload, allow_empty))
            if url.endswith("/createReplyAll"):
                raise GraphSyncError("Microsoft Graph request failed with HTTP 403: ErrorAccessDenied: Access is denied.")
            return {}

        with patch.object(client, "_send_json", side_effect=fake_send_json):
            res = client.send_reply_or_forward(
                "saravanan@sysnetsystem.in",
                "msg-1",
                mode="reply_all",
                to_addresses=["a@example.com"],
                cc_addresses=["b@example.com"],
                bcc_addresses=[],
                subject="Re: Check 12",
                body_text="Test has been passed",
            )
        self.assertEqual(res["sentVia"], "sendMail")
        self.assertEqual(len(calls), 2)
        self.assertTrue(calls[1][0].endswith("/users/saravanan%40sysnetsystem.in/sendMail"))
        self.assertEqual(calls[1][2]["message"]["subject"], "Re: Check 12")


if __name__ == "__main__":
    unittest.main()
