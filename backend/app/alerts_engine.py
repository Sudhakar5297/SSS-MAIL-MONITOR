from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import html
import json
import logging
import os
from pathlib import Path
import re
import smtplib
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from .models import AlertSchedule, AuditEvent, Delivery, Mailbox, utc_now

LOGGER = logging.getLogger("mail_monitor.alerts")
WORKER_ENV_PATH = Path(__file__).resolve().parents[1] / ".env.worker"
SGT = ZoneInfo("Asia/Singapore")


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
        if WORKER_ENV_PATH.exists():
            load_dotenv(WORKER_ENV_PATH, override=True)
        host = os.getenv("SMTP_HOST", "").strip()
        from_email = os.getenv("SMTP_FROM_EMAIL", "").strip()
        if not host or not from_email:
            return None
        port_raw = os.getenv("SMTP_PORT", "587").strip()
        port = int(port_raw) if port_raw.isdigit() else 587
        username = os.getenv("SMTP_USERNAME", "").strip()
        password = os.getenv("SMTP_PASSWORD", "")
        use_tls_raw = os.getenv("SMTP_USE_TLS", "true").strip().lower()
        use_tls = use_tls_raw not in {"0", "false", "no"}
        teams_webhook_url = os.getenv("TEAMS_WEBHOOK_URL", "").strip()
        return cls(
            host=host,
            port=port,
            username=username,
            password=password,
            from_email=from_email,
            use_tls=use_tls,
            teams_webhook_url=teams_webhook_url,
        )


def _safe_eml_filename(subject: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n]+', "_", (subject or "original-email").strip())
    cleaned = cleaned.strip(" ._")[:80] or "original-email"
    return f"{cleaned}.eml"


def _build_alert_html(
    *,
    badge_text: str,
    badge_color: str,
    heading: str,
    intro: str,
    mailbox_name: str,
    mailbox_email: str,
    subject: str,
    sender_name: str,
    sender_address: str,
    received_at: datetime,
    overdue_mins: int,
    repeat_count: int,
    first_supervisor: str,
    higher_supervisor: str,
    has_attachment: bool,
) -> str:
    rec_utc = received_at.replace(tzinfo=timezone.utc) if received_at.tzinfo is None else received_at.astimezone(timezone.utc)
    rec_sgt = rec_utc.astimezone(SGT).strftime("%d %b %Y, %I:%M %p SGT")
    esc = html.escape
    sup_row = (
        f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;'>First-Level Supervisor</td>"
        f"<td style='padding:8px 12px;color:#0f172a;border-bottom:1px solid #e2e8f0;'>{esc(first_supervisor or 'Not configured')}</td></tr>"
    )
    if higher_supervisor:
        sup_row += (
            f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;'>Higher-Level Supervisor</td>"
            f"<td style='padding:8px 12px;color:#0f172a;border-bottom:1px solid #e2e8f0;'>{esc(higher_supervisor)}</td></tr>"
        )
    attach_note = (
        "<p style='margin:14px 0 0;padding:10px 12px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;color:#166534;font-size:13px;'>"
        "<strong>Traceability:</strong> The original email is attached to this alert (<code>.eml</code>) so you can open and inspect it directly.</p>"
        if has_attachment
        else ""
    )
    return (
        "<!doctype html><html><body style=\"margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Arial,sans-serif;color:#0f172a;\">"
        "<div style='max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;'>"
        "<div style='background:#0f172a;padding:16px 22px;color:#ffffff;'>"
        "<div style='font-size:11px;letter-spacing:0.8px;text-transform:uppercase;color:#94a3b8;font-weight:700;'>SYSNET ONE · Mail Monitoring Centre</div>"
        f"<div style='margin-top:6px;display:inline-block;padding:3px 10px;border-radius:999px;background:{badge_color};color:#ffffff;font-size:11px;font-weight:700;'>{esc(badge_text)}</div>"
        f"<h2 style='margin:10px 0 0;font-size:18px;font-weight:700;color:#ffffff;'>{esc(heading)}</h2>"
        "</div>"
        "<div style='padding:20px 22px;'>"
        f"<p style='margin:0 0 14px;font-size:14px;line-height:1.5;color:#334155;'>{esc(intro)}</p>"
        "<table style='width:100%;border-collapse:collapse;font-size:13px;border:1px solid #e2e8f0;border-radius:8px;'>"
        f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;width:180px;border-bottom:1px solid #e2e8f0;'>Mailbox</td>"
        f"<td style='padding:8px 12px;color:#0f172a;font-weight:600;border-bottom:1px solid #e2e8f0;'>{esc(mailbox_name)} ({esc(mailbox_email)})</td></tr>"
        f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;'>Email Subject</td>"
        f"<td style='padding:8px 12px;color:#0f172a;font-weight:600;border-bottom:1px solid #e2e8f0;'>{esc(subject)}</td></tr>"
        f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;'>Sender</td>"
        f"<td style='padding:8px 12px;color:#0f172a;border-bottom:1px solid #e2e8f0;'>{esc(sender_name)} &lt;{esc(sender_address)}&gt;</td></tr>"
        f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;'>Received At</td>"
        f"<td style='padding:8px 12px;color:#0f172a;border-bottom:1px solid #e2e8f0;'>{esc(rec_sgt)}</td></tr>"
        f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;'>Overdue Duration</td>"
        f"<td style='padding:8px 12px;color:#dc2626;font-weight:700;border-bottom:1px solid #e2e8f0;'>{overdue_mins} minute(s)</td></tr>"
        f"<tr><td style='padding:8px 12px;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;'>Alert Repeat Count</td>"
        f"<td style='padding:8px 12px;color:#0f172a;font-weight:600;border-bottom:1px solid #e2e8f0;'>#{repeat_count}</td></tr>"
        f"{sup_row}"
        "</table>"
        f"{attach_note}"
        "<p style='margin:16px 0 0;font-size:12.5px;color:#64748b;'>Please review and acknowledge this email in <strong>SYSNET ONE Mail Monitoring Centre</strong> to stop repeat alerts.</p>"
        "</div></div></body></html>"
    )


def send_smtp_email(
    settings: SmtpSettings,
    to_email: str,
    subject: str,
    body_text: str,
    body_html: str | None = None,
    attachments: list[tuple[str, bytes]] | None = None,
) -> None:
    msg = EmailMessage()
    msg["From"] = settings.from_email
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(body_text)
    if body_html:
        msg.add_alternative(body_html, subtype="html")
    if attachments:
        for filename, data in attachments:
            if not data:
                continue
            if filename.lower().endswith(".eml"):
                msg.add_attachment(data, maintype="message", subtype="rfc822", filename=filename)
            else:
                msg.add_attachment(data, maintype="application", subtype="octet-stream", filename=filename)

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
    body_html: str | None = None,
    attachments: list[tuple[str, bytes]] | None = None,
) -> None:
    sent_any = False
    errors: list[str] = []

    if channel in {"mail", "both"} and to_email:
        if smtp_settings is None:
            errors.append("SMTP is not configured.")
        else:
            try:
                send_smtp_email(
                    smtp_settings,
                    to_email,
                    subject,
                    body_text,
                    body_html=body_html,
                    attachments=attachments,
                )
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
    graph_client=None,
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

        attachments: list[tuple[str, bytes]] | None = None
        if graph_client is not None and delivery.provider_message_id and channel in {"mail", "both"}:
            try:
                mime_bytes = graph_client.get_message_mime(mailbox.email, delivery.provider_message_id)
                if mime_bytes:
                    attachments = [(_safe_eml_filename(delivery.subject), mime_bytes)]
            except Exception as exc:  # noqa: BLE001
                LOGGER.warning("Could not fetch MIME attachment for %s: %s", delivery.id, exc)

        attempt_num = schedule.attempts + 1
        subj = f"[SLA BREACH #{attempt_num}] {mailbox.name}: {delivery.subject}"
        body = (
            f"SYSNET ONE Mail Monitoring Centre — SLA Breach Alert #{attempt_num}\n\n"
            f"Mailbox: {mailbox.name} ({mailbox.email})\n"
            f"Subject: {delivery.subject}\n"
            f"From: {delivery.sender_name} <{delivery.sender_address}>\n"
            f"Overdue by: {overdue_mins} minute(s)\n"
            f"Alert Repeat Count: {attempt_num}\n\n"
            "The original email is attached (.eml) for traceability. "
            "Please review and acknowledge this email in SYSNET ONE Mail Monitoring Centre."
        )
        body_html = _build_alert_html(
            badge_text=f"SLA BREACH · REPEAT #{attempt_num}",
            badge_color="#dc2626",
            heading=delivery.subject or "(no subject)",
            intro="An unacknowledged email has exceeded the 20-minute SLA threshold and requires immediate supervisor review.",
            mailbox_name=mailbox.name,
            mailbox_email=mailbox.email,
            subject=delivery.subject,
            sender_name=delivery.sender_name,
            sender_address=delivery.sender_address,
            received_at=delivery.received_at,
            overdue_mins=overdue_mins,
            repeat_count=attempt_num,
            first_supervisor=first_sup,
            higher_supervisor="",
            has_attachment=bool(attachments),
        )

        try:
            _deliver_alert(
                smtp_settings,
                channel,
                first_sup,
                mailbox.teams_webhook_url,
                subj,
                body,
                body_html=body_html,
                attachments=attachments,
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
                    f"Higher-Level Supervisor: {higher_sup or 'Not set'}\n"
                    f"Subject: {delivery.subject}\n"
                    f"From: {delivery.sender_name} <{delivery.sender_address}>\n"
                    f"Overdue by: {overdue_mins} minute(s)\n"
                    f"This overdue email has repeated 3 times (every {repeat_sec // 60} min) without acknowledgement."
                )
                esc_html = _build_alert_html(
                    badge_text="HIGHER-LEVEL ESCALATION · 3 REPEATS",
                    badge_color="#7c3aed",
                    heading=delivery.subject or "(no subject)",
                    intro=f"This overdue email has triggered 3 repeat alerts (every {repeat_sec // 60} minutes) without acknowledgement.",
                    mailbox_name=mailbox.name,
                    mailbox_email=mailbox.email,
                    subject=delivery.subject,
                    sender_name=delivery.sender_name,
                    sender_address=delivery.sender_address,
                    received_at=delivery.received_at,
                    overdue_mins=overdue_mins,
                    repeat_count=attempt_num,
                    first_supervisor=first_sup,
                    higher_supervisor=higher_sup,
                    has_attachment=bool(attachments),
                )
                try:
                    _deliver_alert(
                        smtp_settings,
                        channel,
                        higher_sup,
                        mailbox.teams_webhook_url,
                        esc_subj,
                        esc_body,
                        body_html=esc_html,
                        attachments=attachments,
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
                    f"Higher-Level Supervisor: {higher_sup or 'Not set'}\n"
                    f"Total Supervisor Alerts Reached: {mailbox.supervisor_alert_count}\n"
                    f"Latest Triggering Email: {delivery.subject} (from {delivery.sender_address})\n\n"
                    f"This mailbox has faced {mailbox.supervisor_alert_count} supervisor alerts."
                )
                mb_html = _build_alert_html(
                    badge_text=f"MAILBOX THRESHOLD · {mailbox.supervisor_alert_count} ALERTS",
                    badge_color="#b91c1c",
                    heading=f"{mailbox.name} reached {mailbox.supervisor_alert_count} supervisor alerts",
                    intro="This mailbox has accumulated 10+ supervisor alerts and requires higher-level management review.",
                    mailbox_name=mailbox.name,
                    mailbox_email=mailbox.email,
                    subject=delivery.subject,
                    sender_name=delivery.sender_name,
                    sender_address=delivery.sender_address,
                    received_at=delivery.received_at,
                    overdue_mins=overdue_mins,
                    repeat_count=attempt_num,
                    first_supervisor=first_sup,
                    higher_supervisor=higher_sup,
                    has_attachment=bool(attachments),
                )
                try:
                    _deliver_alert(
                        smtp_settings,
                        channel,
                        higher_sup,
                        mailbox.teams_webhook_url,
                        mb_subj,
                        mb_body,
                        body_html=mb_html,
                        attachments=attachments,
                    )
                    mailbox.last_mailbox_escalation_count = mailbox.supervisor_alert_count
                    schedule.escalation_level = 2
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
