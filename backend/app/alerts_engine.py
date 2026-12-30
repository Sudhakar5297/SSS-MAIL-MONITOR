from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import json
import logging
import os
from pathlib import Path
import smtplib
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4

from dotenv import dotenv_values
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from .models import AlertSchedule, AuditEvent, Delivery, Mailbox, utc_now

LOGGER = logging.getLogger("mail_monitor.alerts")
WORKER_ENV_PATH = Path(__file__).resolve().parents[1] / ".env.worker"


@dataclass
class SmtpSettings:
    host: str
    port: int
    username: str
    password: str
    from_email: str
    use_tls: bool
    teams_webhook_url: str = ""

    @classmethod
    def from_env(cls) -> "SmtpSettings | None":
        values = dotenv_values(WORKER_ENV_PATH) if WORKER_ENV_PATH.exists() else {}
        host = (values.get("SMTP_HOST") or os.getenv("SMTP_HOST", "")).strip()
        from_email = (values.get("SMTP_FROM_EMAIL") or os.getenv("SMTP_FROM_EMAIL", "")).strip()
        if not host or not from_email:
            return None
        port_raw = (values.get("SMTP_PORT") or os.getenv("SMTP_PORT", "587")).strip()
        port = int(port_raw) if port_raw.isdigit() else 587
        username = (values.get("SMTP_USERNAME") or os.getenv("SMTP_USERNAME", "")).strip()
        password = values.get("SMTP_PASSWORD") or os.getenv("SMTP_PASSWORD", "")
        use_tls_raw = (values.get("SMTP_USE_TLS") or os.getenv("SMTP_USE_TLS", "true")).strip().lower()
        use_tls = use_tls_raw not in {"0", "false", "no"}
        teams_webhook_url = (values.get("TEAMS_WEBHOOK_URL") or os.getenv("TEAMS_WEBHOOK_URL", "")).strip()
        return cls(
            host=host,
            port=port,
            username=username,
            password=password,
            from_email=from_email,
            use_tls=use_tls,
            teams_webhook_url=teams_webhook_url,
        )


def send_smtp_email(
    settings: SmtpSettings,
    to_email: str,
    subject: str,
    body_text: str,
    body_html: str | None = None,
) -> None:
    msg = EmailMessage()
    msg["From"] = settings.from_email
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body_text)
    if body_html:
        msg.add_alternative(body_html, subtype="html")

    if settings.port == 465 and not settings.use_tls:
        with smtplib.SMTP_SSL(settings.host, settings.port, timeout=15) as server:
            if settings.username:
                server.login(settings.username, settings.password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(settings.host, settings.port, timeout=15) as server:
            if settings.use_tls:
                server.starttls()
            if settings.username:
                server.login(settings.username, settings.password)
            server.send_message(msg)


def send_teams_alert(webhook_url: str, title: str, text: str) -> None:
    payload = json.dumps({
        "@type": "MessageCard",
        "@context": "https://schema.org/extensions",
        "themeColor": "DC2626",
        "summary": title,
        "title": title,
        "text": text,
    }).encode("utf-8")
    request = Request(
        webhook_url,
        data=payload,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    try:
        with urlopen(request, timeout=15) as response:
            response.read()
    except (HTTPError, URLError, TimeoutError, OSError) as error:
        raise RuntimeError(f"Teams webhook failed: {error}") from error


def _deliver_alert(
    smtp_settings: SmtpSettings | None,
    channel: str,
    to_email: str | None,
    webhook_url: str | None,
    subject: str,
    body_text: str,
) -> None:
    sent_any = False
    errors: list[str] = []

    if channel in {"mail", "both"} and to_email:
        if smtp_settings is None:
            errors.append("SMTP is not configured.")
        else:
            try:
                send_smtp_email(smtp_settings, to_email, subject, body_text)
                sent_any = True
            except Exception as exc:  # noqa: BLE001
                errors.append(f"SMTP error: {exc}")

    effective_webhook = (webhook_url or "").strip() or (smtp_settings.teams_webhook_url if smtp_settings else "")
    if channel in {"teams", "both"}:
        if not effective_webhook:
            errors.append("Teams webhook URL is not configured.")
        else:
            try:
                send_teams_alert(effective_webhook, subject, body_text)
                sent_any = True
            except Exception as exc:  # noqa: BLE001
                errors.append(f"Teams error: {exc}")

    if not sent_any and errors:
        raise RuntimeError("; ".join(errors))


def dispatch_due_alerts(
    session: Session,
    now: datetime | None = None,
    smtp_loader=SmtpSettings.from_env,
) -> dict[str, int]:
    current_now = now or utc_now()
    smtp_settings = smtp_loader()
    dispatched = 0
    escalated_repeats = 0
    escalated_mailbox = 0

    overdue_cutoff = current_now - timedelta(minutes=20)
    overdue_deliveries = session.scalars(
        select(Delivery)
        .options(joinedload(Delivery.mailbox))
        .join(Delivery.mailbox)
        .where(
            Delivery.status == "pending",
            Delivery.deleted_at.is_(None),
            Delivery.received_at <= overdue_cutoff,
            Mailbox.enabled.is_(True),
            Mailbox.deleted_at.is_(None),
        )
    ).unique().all()

    for delivery in overdue_deliveries:
        mailbox = delivery.mailbox
        schedule = session.scalar(
            select(AlertSchedule).where(
                AlertSchedule.delivery_id == delivery.id,
                AlertSchedule.reopen_cycle == delivery.reopen_cycle,
                AlertSchedule.sequence == 0,
            )
        )
        if schedule is None:
            schedule = AlertSchedule(
                id=str(uuid4()),
                delivery_id=delivery.id,
                reopen_cycle=delivery.reopen_cycle,
                sequence=0,
                due_at=delivery.due_at,
                next_attempt_at=current_now,
                status="pending",
                escalation_level=1,
                recipient=mailbox.first_level_supervisor_email,
                channel=mailbox.alert_channel or "mail",
            )
            session.add(schedule)
            session.flush()

        if schedule.status not in {"pending", "retrying"}:
            continue
        next_at = (
            schedule.next_attempt_at.replace(tzinfo=timezone.utc)
            if schedule.next_attempt_at.tzinfo is None
            else schedule.next_attempt_at.astimezone(timezone.utc)
        )
        if next_at > current_now:
            continue

        repeat_sec = max(60, int(mailbox.alert_repeat_seconds or 300))
        channel = mailbox.alert_channel or "mail"
        first_sup = (mailbox.first_level_supervisor_email or "").strip()
        higher_sup = (mailbox.higher_level_supervisor_email or "").strip()

        if not first_sup and channel in {"mail", "both"} and not mailbox.teams_webhook_url:
            continue

        overdue_mins = max(20, int((current_now - (
            delivery.received_at.replace(tzinfo=timezone.utc)
            if delivery.received_at.tzinfo is None
            else delivery.received_at.astimezone(timezone.utc)
        )).total_seconds() // 60))

        attempt_num = schedule.attempts + 1
        subj = f"[SLA BREACH #{attempt_num}] {mailbox.name}: {delivery.subject}"
        body = (
            f"Mailbox: {mailbox.name} ({mailbox.email})\n"
            f"Subject: {delivery.subject}\n"
            f"From: {delivery.sender_name} <{delivery.sender_address}>\n"
            f"Overdue by: {overdue_mins} minute(s)\n"
            f"Alert Repeat Count: {attempt_num}\n\n"
            "Please review and acknowledge this email in SYSNET ONE Mail Monitoring Centre."
        )

        try:
            _deliver_alert(
                smtp_settings,
                channel,
                first_sup,
                mailbox.teams_webhook_url,
                subj,
                body,
            )
            schedule.attempts = attempt_num
            schedule.status = "retrying"
            schedule.dispatched_at = schedule.dispatched_at or current_now
            schedule.next_attempt_at = current_now + timedelta(seconds=repeat_sec)
            schedule.recipient = first_sup or "Teams"
            schedule.channel = channel
            schedule.last_error = None
            schedule.updated_at = current_now
            mailbox.supervisor_alert_count = int(mailbox.supervisor_alert_count or 0) + 1
            dispatched += 1

            # Rule: if repeat happens 3 times, escalate to next higher-level supervisor
            if attempt_num == 3 and (higher_sup or channel in {"teams", "both"}):
                esc_subj = f"[ESCALATION · 3 REPEATS] {mailbox.name}: {delivery.subject}"
                esc_body = (
                    f"Higher-Level Escalation Notice (3 Unacknowledged Repeats)\n\n"
                    f"Mailbox: {mailbox.name} ({mailbox.email})\n"
                    f"First-Level Supervisor: {first_sup or 'Not set'}\n"
                    f"Subject: {delivery.subject}\n"
                    f"From: {delivery.sender_name} <{delivery.sender_address}>\n"
                    f"Overdue by: {overdue_mins} minute(s)\n"
                    f"This overdue email has repeated 3 times (every {repeat_sec // 60} min) without acknowledgement."
                )
                try:
                    _deliver_alert(
                        smtp_settings,
                        channel,
                        higher_sup,
                        mailbox.teams_webhook_url,
                        esc_subj,
                        esc_body,
                    )
                    schedule.escalation_level = 2
                    escalated_repeats += 1
                    session.add(AuditEvent(
                        id=str(uuid4()),
                        delivery_id=delivery.id,
                        event_type="alert_escalated_3_repeats",
                        actor_id="system",
                        actor="sla_escalation_engine",
                        old_state=delivery.status,
                        new_state=delivery.status,
                        event_data={
                            "recipient": higher_sup or "Teams",
                            "attempts": attempt_num,
                            "mailbox": mailbox.email,
                        },
                    ))
                except Exception as exc:  # noqa: BLE001
                    LOGGER.warning("3-repeat escalation failed: %s", exc)

            # Rule: if mailbox reaches 10 supervisor alerts, escalate to higher-level supervisor
            milestone = int(mailbox.last_mailbox_escalation_count or 0)
            if (
                int(mailbox.supervisor_alert_count or 0) - milestone >= 10
                and (higher_sup or channel in {"teams", "both"})
            ):
                mb_subj = f"[MAILBOX ESCALATION · 10 ALERTS] {mailbox.name}"
                mb_body = (
                    f"Higher-Level Mailbox Threshold Notice\n\n"
                    f"Mailbox: {mailbox.name} ({mailbox.email})\n"
                    f"First-Level Supervisor: {first_sup or 'Not set'}\n"
                    f"Total Supervisor Alerts Reached: {mailbox.supervisor_alert_count}\n"
                    f"Latest Triggering Email: {delivery.subject} (from {delivery.sender_address})\n\n"
                    f"This mailbox has faced {mailbox.supervisor_alert_count} supervisor alerts."
                )
                try:
                    _deliver_alert(
                        smtp_settings,
                        channel,
                        higher_sup,
                        mailbox.teams_webhook_url,
                        mb_subj,
                        mb_body,
                    )
                    mailbox.last_mailbox_escalation_count = mailbox.supervisor_alert_count
                    escalated_mailbox += 1
                    session.add(AuditEvent(
                        id=str(uuid4()),
                        delivery_id=delivery.id,
                        event_type="alert_escalated_10_mailbox",
                        actor_id="system",
                        actor="sla_escalation_engine",
                        old_state=delivery.status,
                        new_state=delivery.status,
                        event_data={
                            "recipient": higher_sup or "Teams",
                            "supervisorAlertCount": mailbox.supervisor_alert_count,
                            "mailbox": mailbox.email,
                        },
                    ))
                except Exception as exc:  # noqa: BLE001
                    LOGGER.warning("10-alert mailbox escalation failed: %s", exc)
        except Exception as exc:  # noqa: BLE001
            schedule.last_error = str(exc)[:990]
            schedule.next_attempt_at = current_now + timedelta(seconds=repeat_sec)
            schedule.updated_at = current_now

    session.commit()
    return {
        "dispatched": dispatched,
        "escalatedRepeats": escalated_repeats,
        "escalatedMailbox": escalated_mailbox,
    }
