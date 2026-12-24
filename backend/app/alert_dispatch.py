from datetime import datetime, timedelta, timezone
from typing import Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from .models import AlertSchedule, Delivery, OutboxEvent, utc_now


class AlertDispatchError(RuntimeError):
    pass


class AlertProvider(Protocol):
    def send(self, schedule: AlertSchedule) -> str:
        ...


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def _backoff(attempt: int) -> timedelta:
    return timedelta(minutes=min(2 ** max(0, attempt - 1), 60))


def _create_repeat(
    session: Session,
    schedule: AlertSchedule,
    delivery: Delivery,
    now: datetime,
) -> None:
    if delivery.status != "pending" or not delivery.alert_repeat_seconds:
        return
    session.add(AlertSchedule(
        delivery_id=delivery.id,
        reopen_cycle=schedule.reopen_cycle,
        sequence=schedule.sequence + 1,
        due_at=now + timedelta(seconds=delivery.alert_repeat_seconds),
        status="pending",
        attempts=0,
        next_attempt_at=now + timedelta(seconds=delivery.alert_repeat_seconds),
        created_at=now,
        updated_at=now,
    ))


def dispatch_due_alerts(
    session: Session,
    provider: AlertProvider,
    now: datetime | None = None,
    limit: int = 100,
    max_attempts: int = 5,
) -> dict[str, int]:
    current = now or utc_now()
    schedules = session.scalars(
        select(AlertSchedule)
        .options(joinedload(AlertSchedule.delivery))
        .where(
            AlertSchedule.status.in_(("pending", "retrying")),
            AlertSchedule.next_attempt_at <= current,
        )
        .order_by(AlertSchedule.due_at, AlertSchedule.id)
        .limit(limit)
        .with_for_update(skip_locked=True)
    ).all()
    dispatched = 0
    retried = 0
    failed = 0

    for schedule in schedules:
        delivery = schedule.delivery
        if delivery.status != "pending":
            schedule.status = "cancelled"
            schedule.updated_at = current
            session.commit()
            continue

        attempt = schedule.attempts + 1
        try:
            provider_reference = provider.send(schedule)
        except AlertDispatchError as error:
            schedule.attempts = attempt
            schedule.last_error = str(error)[:1000]
            schedule.updated_at = current
            if attempt >= max_attempts:
                schedule.status = "failed"
                failed += 1
            else:
                schedule.status = "retrying"
                schedule.next_attempt_at = current + _backoff(attempt)
                retried += 1
            session.commit()
            continue

        schedule.status = "dispatched"
        schedule.attempts = attempt
        schedule.provider_reference = provider_reference
        schedule.dispatched_at = current
        schedule.updated_at = current
        schedule.last_error = None
        session.add(OutboxEvent(
            event_type="mail.email.sla_breached",
            aggregate_id=delivery.id,
            payload={
                "delivery_id": delivery.id,
                "mailbox_id": delivery.mailbox_id,
                "alert_schedule_id": schedule.id,
                "provider_reference": provider_reference,
                "occurred_at": current.isoformat(),
            },
            occurred_at=current,
        ))
        _create_repeat(session, schedule, delivery, current)
        session.commit()
        dispatched += 1

    return {"dispatched": dispatched, "retried": retried, "failed": failed}
