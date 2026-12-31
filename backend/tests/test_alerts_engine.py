import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.alerts_engine import SmtpSettings, dispatch_due_alerts
from backend.app.database import Base
from backend.app.main import _missed_alerts_rows
from backend.app.models import AlertSchedule, AuditEvent, Delivery, Mailbox


class AlertsEngineTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.mailbox = Mailbox(
            id="mb-alert-1",
            name="Helpdesk",
            email="helpdesk@example.com",
            category="Helpdesk",
            ack_sla_seconds=1200,
            supervisor_alert_seconds=600,
            alert_repeat_seconds=300,
            first_level_supervisor_email="l1@example.com",
            higher_level_supervisor_email="l2@example.com",
            alert_channel="mail",
        )
        self.session.add(self.mailbox)
        self.session.commit()
        self.smtp = SmtpSettings(
            host="smtp.example.com",
            port=587,
            username="alerts@example.com",
            password="secret",
            from_email="alerts@example.com",
            use_tls=True,
        )

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_3_repeats_escalate_to_higher_level_and_missed_after_5_mins(self):
        t0 = datetime(2026, 12, 30, 8, 0, tzinfo=timezone.utc)
        delivery = Delivery(
            id="del-esc-1",
            mailbox_id=self.mailbox.id,
            provider_message_id="msg-esc-1",
            subject="Urgent outage",
            sender_name="Client",
            sender_address="client@example.com",
            received_at=t0 - timedelta(minutes=25),
            due_at=t0 - timedelta(minutes=5),
            status="pending",
        )
        self.session.add(delivery)
        self.session.commit()

        sent_emails = []

        def fake_send(_cfg, to_email, subject, _body, body_html=None, attachments=None):
            sent_emails.append((to_email, subject, body_html, attachments))

        class FakeMimeClient:
            def get_message_mime(self, _mailbox, _msg_id):
                return b"Subject: Urgent outage\r\n\r\nOriginal email body"

        with patch("backend.app.alerts_engine.send_smtp_email", side_effect=fake_send):
            r1 = dispatch_due_alerts(self.session, now=t0, smtp_loader=lambda: self.smtp, graph_client=FakeMimeClient())
            r2 = dispatch_due_alerts(self.session, now=t0 + timedelta(minutes=5), smtp_loader=lambda: self.smtp, graph_client=FakeMimeClient())
            r3 = dispatch_due_alerts(self.session, now=t0 + timedelta(minutes=10), smtp_loader=lambda: self.smtp, graph_client=FakeMimeClient())

        self.assertEqual(r1["dispatched"], 1)
        self.assertEqual(r2["dispatched"], 1)
        self.assertEqual(r3["dispatched"], 1)
        self.assertEqual(r3["escalatedRepeats"], 1)
        self.assertEqual(sent_emails[-1][0], "l2@example.com")
        self.assertIn("3 REPEATS", sent_emails[-1][1])
        self.assertIn("SYSNET ONE", sent_emails[0][2])
        self.assertEqual(sent_emails[0][3][0][0], "Urgent outage.eml")

        missed = _missed_alerts_rows(self.session, {self.mailbox.id}, t0 + timedelta(minutes=6))
        self.assertEqual(len(missed), 1)
        self.assertEqual(missed[0]["deliveryId"], delivery.id)

    def test_10_mailbox_alerts_escalate_to_higher_level(self):
        t0 = datetime(2026, 12, 30, 9, 0, tzinfo=timezone.utc)
        self.mailbox.supervisor_alert_count = 9
        self.session.add(Delivery(
            id="del-10",
            mailbox_id=self.mailbox.id,
            provider_message_id="msg-10",
            subject="Tenth alert",
            sender_name="Client",
            sender_address="client@example.com",
            received_at=t0 - timedelta(minutes=25),
            due_at=t0 - timedelta(minutes=5),
            status="pending",
        ))
        self.session.commit()

        sent_emails = []
        with patch("backend.app.alerts_engine.send_smtp_email", side_effect=lambda _c, to, subj, _b, body_html=None, attachments=None: sent_emails.append((to, subj))):
            res = dispatch_due_alerts(self.session, now=t0, smtp_loader=lambda: self.smtp)

        self.assertEqual(res["escalatedMailbox"], 1)
        self.assertTrue(any(to == "l2@example.com" and "10 ALERTS" in subj for to, subj in sent_emails))
        self.assertIsNotNone(
            self.session.scalar(select(AuditEvent).where(AuditEvent.event_type == "alert_escalated_10_mailbox"))
        )


if __name__ == "__main__":
    unittest.main()
