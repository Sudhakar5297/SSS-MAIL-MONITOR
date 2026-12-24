import unittest
from datetime import datetime, timedelta, timezone
import os

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@127.0.0.1:5432/sysnet_mail_monitor")

from backend.app.alert_dispatch import AlertDispatchError, dispatch_due_alerts
from backend.app.database import Base
from backend.app.models import AlertSchedule, Delivery, Mailbox, OutboxEvent


class FakeProvider:
    def __init__(self, error=None):
        self.error = error
        self.sent = []

    def send(self, schedule):
        self.sent.append(schedule.id)
        if self.error:
            raise AlertDispatchError(self.error)
        return "provider-message-1"


class AlertDispatchTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        ).execution_options(schema_translate_map={"mail_monitor": None})
        Base.metadata.create_all(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.now = datetime(2026, 12, 18, 10, 0, tzinfo=timezone.utc)
        self.session.add(Mailbox(
            id="mb-1",
            name="Helpdesk",
            email="helpdesk@example.com",
            category="Helpdesk",
            ack_sla_seconds=900,
        ))
        self.session.add(Delivery(
            id="delivery-1",
            mailbox_id="mb-1",
            subject="VPN request",
            sender_name="Alex",
            sender_address="alex@example.com",
            received_at=self.now - timedelta(minutes=20),
            captured_at=self.now - timedelta(minutes=20),
            due_at=self.now - timedelta(minutes=5),
            alert_due_at=self.now - timedelta(minutes=10),
            alert_repeat_seconds=300,
            status="pending",
            version=1,
        ))
        self.session.add(AlertSchedule(
            id="alert-1",
            delivery_id="delivery-1",
            reopen_cycle=0,
            sequence=0,
            due_at=self.now - timedelta(minutes=10),
            status="pending",
            attempts=0,
            next_attempt_at=self.now - timedelta(minutes=10),
            created_at=self.now,
            updated_at=self.now,
        ))
        self.session.commit()

    def tearDown(self):
        self.session.close()
        self.engine.dispose()

    def test_dispatch_success_creates_outbox_and_next_repeat(self):
        provider = FakeProvider()

        result = dispatch_due_alerts(self.session, provider, now=self.now)

        self.assertEqual(result["dispatched"], 1)
        self.assertEqual(provider.sent, ["alert-1"])
        schedule = self.session.get(AlertSchedule, "alert-1")
        self.assertEqual(schedule.status, "dispatched")
        self.assertEqual(schedule.provider_reference, "provider-message-1")
        self.assertEqual(self.session.scalar(select(OutboxEvent).where(
            OutboxEvent.event_type == "mail.email.sla_breached"
        )).aggregate_id, "delivery-1")
        repeat = self.session.scalar(select(AlertSchedule).where(
            AlertSchedule.sequence == 1
        ))
        self.assertEqual(repeat.due_at, self.now + timedelta(minutes=5))

    def test_provider_failure_uses_durable_retry_state(self):
        provider = FakeProvider(error="provider unavailable")

        result = dispatch_due_alerts(
            self.session,
            provider,
            now=self.now,
            max_attempts=2,
        )

        self.assertEqual(result["retried"], 1)
        schedule = self.session.get(AlertSchedule, "alert-1")
        self.assertEqual(schedule.status, "retrying")
        self.assertEqual(schedule.attempts, 1)
        self.assertEqual(schedule.next_attempt_at, self.now + timedelta(minutes=1))
        self.assertEqual(schedule.last_error, "provider unavailable")


if __name__ == "__main__":
    unittest.main()
