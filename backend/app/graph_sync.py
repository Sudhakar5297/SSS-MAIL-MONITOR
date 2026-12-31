import base64
from datetime import datetime, timedelta, timezone
import html
import json
import logging
import os
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

load_dotenv(Path(__file__).resolve().parents[1] / ".env.worker")

from .alerts_engine import dispatch_due_alerts
from .database import SessionLocal, engine
from .models import AlertSchedule, Delivery, GraphSyncCursor, Mailbox, utc_now
from .workflow import record_deliveries_received


GRAPH_ROOT = "https://graph.microsoft.com/v1.0"
GRAPH_SELECT = "id,subject,from,toRecipients,ccRecipients,receivedDateTime,isRead,webLink"
GRAPH_MESSAGE_SELECT = (
    f"{GRAPH_SELECT},sentDateTime,createdDateTime,lastModifiedDateTime,isDraft"
)
RETRYABLE_STATUSES = {429, 500, 502, 503, 504}
LOGGER = logging.getLogger("mail_monitor.graph_sync")


class GraphSyncError(RuntimeError):
    pass


class GraphSettings:
    def __init__(self, tenant_id: str, client_id: str, client_secret: str, interval_seconds: int):
        self.tenant_id = tenant_id
        self.client_id = client_id
        self.client_secret = client_secret
        self.interval_seconds = interval_seconds

    @classmethod
    def from_env(cls):
        tenant_id = os.getenv("GRAPH_TENANT_ID", "").strip()
        client_id = os.getenv("GRAPH_CLIENT_ID", "").strip()
        client_secret = os.getenv("GRAPH_CLIENT_SECRET", "")
        configured = (tenant_id, client_id, client_secret)
        if not any(configured):
            raise RuntimeError("Graph sync requires GRAPH_TENANT_ID, GRAPH_CLIENT_ID, and GRAPH_CLIENT_SECRET.")
        if not all(configured):
            raise RuntimeError("GRAPH_TENANT_ID, GRAPH_CLIENT_ID, and GRAPH_CLIENT_SECRET must all be configured.")
        try:
            interval_seconds = int(os.getenv("GRAPH_POLL_INTERVAL_SECONDS", "60"))
        except ValueError as error:
            raise RuntimeError("GRAPH_POLL_INTERVAL_SECONDS must be an integer.") from error
        if interval_seconds < 10:
            raise RuntimeError("GRAPH_POLL_INTERVAL_SECONDS must be at least 10.")
        return cls(tenant_id, client_id, client_secret, interval_seconds)


class GraphClient:
    def __init__(self, settings: GraphSettings):
        self.settings = settings
        self._token = None
        self._token_expiry = 0.0

    def _token_roles(self) -> list[str]:
        if not self._token or "." not in self._token:
            return []
        try:
            payload_b64 = self._token.split(".")[1]
            payload_b64 += "=" * (-len(payload_b64) % 4)
            claims = json.loads(base64.urlsafe_b64decode(payload_b64))
            roles = claims.get("roles")
            return [str(r) for r in roles] if isinstance(roles, list) else []
        except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
            return []

    @staticmethod
    def _parse_http_error(error: HTTPError) -> GraphSyncError:
        detail = ""
        try:
            raw_body = error.read().decode("utf-8", errors="replace")
            parsed_error = json.loads(raw_body) if raw_body.strip() else {}
        except (OSError, UnicodeDecodeError, json.JSONDecodeError):
            parsed_error = {}
        if isinstance(parsed_error, dict):
            graph_err = parsed_error.get("error")
            if isinstance(graph_err, dict):
                code = str(graph_err.get("code") or "").strip()
                msg = str(graph_err.get("message") or "").strip()
                detail = f"{code}: {msg}" if code and msg else (msg or code)
            elif isinstance(graph_err, str):
                desc = str(parsed_error.get("error_description") or "").strip()
                detail = f"{graph_err}: {desc}" if desc else graph_err
        if error.code == 403 and "Access is denied" in detail:
            detail = f"{detail} (Ensure Mail.Send Application permission with Admin Consent is granted if sending mail.)"
        message = (
            f"Microsoft Graph request failed with HTTP {error.code}: {detail}"
            if detail
            else f"Microsoft Graph request failed with HTTP {error.code}."
        )
        return GraphSyncError(message)

    def _read_json(self, request: Request, retry: bool, *, allow_empty: bool = False) -> dict:
        attempts = 4 if retry else 1
        for attempt in range(attempts):
            try:
                with urlopen(request, timeout=20) as response:
                    raw = response.read()
                    if allow_empty and not raw.strip():
                        return {}
                    payload = json.loads(raw)
                if not isinstance(payload, dict):
                    raise GraphSyncError("Microsoft Graph returned an invalid response.")
                return payload
            except HTTPError as error:
                if retry and error.code in RETRYABLE_STATUSES and attempt + 1 < attempts:
                    retry_after = error.headers.get("Retry-After", "")
                    delay = int(retry_after) if retry_after.isdigit() else 2 ** attempt
                    time.sleep(min(delay, 30))
                    continue
                raise self._parse_http_error(error) from error
            except (URLError, TimeoutError, OSError) as error:
                if retry and attempt + 1 < attempts:
                    time.sleep(2 ** attempt)
                    continue
                LOGGER.warning(
                    "Microsoft Graph connection error for %s: %r",
                    request.full_url.split("?")[0],
                    error,
                )
                raise GraphSyncError("Microsoft Graph could not be reached.") from error
            except (json.JSONDecodeError, UnicodeDecodeError) as error:
                raise GraphSyncError("Microsoft Graph returned invalid JSON.") from error
        raise GraphSyncError("Microsoft Graph request failed after retries.")

    def _send_json(self, url: str, method: str, payload: dict | None = None, *, allow_empty: bool = False) -> dict:
        self._validate_graph_url(url)
        data = json.dumps(payload).encode("utf-8") if payload is not None else b""
        request = Request(
            url,
            data=data,
            method=method,
            headers={
                "Authorization": f"Bearer {self._get_token()}",
                "Content-Type": "application/json",
                "Accept": "application/json",
                "Prefer": 'IdType="ImmutableId"',
            },
        )
        return self._read_json(request, retry=True, allow_empty=allow_empty)

    def _get_token(self) -> str:
        if self._token and time.monotonic() < self._token_expiry:
            return self._token
        token_url = (
            f"https://login.microsoftonline.com/{quote(self.settings.tenant_id, safe='')}"
            "/oauth2/v2.0/token"
        )
        body = urlencode({
            "client_id": self.settings.client_id,
            "client_secret": self.settings.client_secret,
            "scope": "https://graph.microsoft.com/.default",
            "grant_type": "client_credentials",
        }).encode()
        request = Request(token_url, data=body, headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
        })
        payload = self._read_json(request, retry=True)
        token = payload.get("access_token")
        expires_in = payload.get("expires_in")
        if not isinstance(token, str) or not token or not isinstance(expires_in, (int, float)):
            raise GraphSyncError("Microsoft identity platform returned an invalid access token response.")
        self._token = token
        self._token_expiry = time.monotonic() + max(0, expires_in - 60)
        return token

    @staticmethod
    def _validate_graph_url(url: str) -> None:
        try:
            parsed = urlsplit(url)
            port = parsed.port
        except ValueError as error:
            raise GraphSyncError("Microsoft Graph returned an invalid continuation URL.") from error
        if (
            parsed.scheme != "https"
            or parsed.hostname != "graph.microsoft.com"
            or port not in (None, 443)
            or not parsed.path.startswith("/v1.0/")
        ):
            raise GraphSyncError("Microsoft Graph returned an unexpected continuation URL.")

    def delta_pages(
        self,
        mailbox_email: str,
        folder_id: str,
        delta_link: str | None,
        initial_sync_from: datetime,
    ):
        if delta_link:
            url = delta_link
        else:
            if initial_sync_from.tzinfo is None:
                raise GraphSyncError("The initial sync timestamp must include a timezone.")
            mailbox = quote(mailbox_email, safe="")
            folder = quote(folder_id, safe="")
            query = urlencode({
                "$select": GRAPH_SELECT,
                "$filter": f"receivedDateTime ge {initial_sync_from.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')}",
            })
            url = f"{GRAPH_ROOT}/users/{mailbox}/mailFolders/{folder}/messages/delta?{query}"

        while True:
            self._validate_graph_url(url)
            request = Request(url, headers={
                "Authorization": f"Bearer {self._get_token()}",
                "Accept": "application/json",
                "Prefer": 'IdType="ImmutableId", odata.maxpagesize=100',
            })
            payload = self._read_json(request, retry=True)
            messages = payload.get("value")
            if not isinstance(messages, list) or not all(isinstance(item, dict) for item in messages):
                raise GraphSyncError("Microsoft Graph returned an invalid delta page.")
            next_link = payload.get("@odata.nextLink")
            next_delta_link = payload.get("@odata.deltaLink")
            if next_link is not None and not isinstance(next_link, str):
                raise GraphSyncError("Microsoft Graph returned an invalid nextLink.")
            if next_delta_link is not None and not isinstance(next_delta_link, str):
                raise GraphSyncError("Microsoft Graph returned an invalid deltaLink.")
            yield messages, next_link, next_delta_link
            if next_link:
                url = next_link
                continue
            if not next_delta_link:
                raise GraphSyncError("Microsoft Graph delta response did not include a continuation link.")
            return

    def get_message(self, mailbox_email: str, provider_message_id: str) -> dict:
        mailbox = quote(mailbox_email, safe="")
        message_id = quote(provider_message_id, safe="")
        query = urlencode({"$select": GRAPH_MESSAGE_SELECT})
        url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{message_id}?{query}"
        self._validate_graph_url(url)
        request = Request(url, headers={
            "Authorization": f"Bearer {self._get_token()}",
            "Accept": "application/json",
            "Prefer": 'IdType="ImmutableId"',
        })
        return self._read_json(request, retry=True)

    def get_message_content(self, mailbox_email: str, provider_message_id: str) -> dict:
        mailbox = quote(mailbox_email, safe="")
        message_id = quote(provider_message_id, safe="")
        query = urlencode({
            "$select": (
                "id,subject,from,replyTo,toRecipients,ccRecipients,"
                "receivedDateTime,body,bodyPreview,hasAttachments,webLink,"
                "internetMessageId,conversationId"
            ),
        })
        url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{message_id}?{query}"
        self._validate_graph_url(url)
        request = Request(url, headers={
            "Authorization": f"Bearer {self._get_token()}",
            "Accept": "application/json",
            "Prefer": 'IdType="ImmutableId"',
        })
        return self._read_json(request, retry=True)

    def get_message_attachments(self, mailbox_email: str, provider_message_id: str) -> list[dict]:
        mailbox = quote(mailbox_email, safe="")
        message_id = quote(provider_message_id, safe="")
        query = urlencode({"$select": "id,name,contentType,size,isInline"})
        url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{message_id}/attachments?{query}"
        self._validate_graph_url(url)
        request = Request(url, headers={
            "Authorization": f"Bearer {self._get_token()}",
            "Accept": "application/json",
            "Prefer": 'IdType="ImmutableId"',
        })
        payload = self._read_json(request, retry=True)
        items = payload.get("value")
        return items if isinstance(items, list) else []

    def get_attachment_content(
        self,
        mailbox_email: str,
        provider_message_id: str,
        attachment_id: str,
    ) -> dict:
        mailbox = quote(mailbox_email, safe="")
        message_id = quote(provider_message_id, safe="")
        att_id = quote(attachment_id, safe="")
        url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{message_id}/attachments/{att_id}"
        self._validate_graph_url(url)
        request = Request(url, headers={
            "Authorization": f"Bearer {self._get_token()}",
            "Accept": "application/json",
            "Prefer": 'IdType="ImmutableId"',
        })
        return self._read_json(request, retry=True)

    def get_message_mime(self, mailbox_email: str, provider_message_id: str) -> bytes:
        mailbox = quote(mailbox_email, safe="")
        message_id = quote(provider_message_id, safe="")
        url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{message_id}/$value"
        self._validate_graph_url(url)
        request = Request(url, headers={
            "Authorization": f"Bearer {self._get_token()}",
            "Accept": "*/*",
            "Prefer": 'IdType="ImmutableId"',
        })
        try:
            with urlopen(request, timeout=20) as response:
                return response.read()
        except HTTPError as error:
            raise self._parse_http_error(error) from error
        except (URLError, TimeoutError, OSError) as error:
            raise GraphSyncError("Microsoft Graph could not be reached for MIME export.") from error

    def _raise_send_forbidden(self, send_error: GraphSyncError) -> None:
        roles = self._token_roles()
        roles_text = ", ".join(roles) if roles else "none"
        if "Mail.Send" not in roles:
            raise GraphSyncError(
                f"{send_error} [Token roles for client {self.settings.client_id}: {roles_text}. "
                "Mail.Send (Application) with Admin Consent is not in the token yet.]"
            ) from send_error
        raise GraphSyncError(
            f"{send_error} [Token already has Mail.Send ({roles_text}), so Exchange Online "
            "ApplicationAccessPolicy / RBAC for Applications is blocking send for this mailbox.]"
        ) from send_error

    def send_reply_or_forward(
        self,
        mailbox_email: str,
        provider_message_id: str,
        *,
        mode: str,
        to_addresses: list[str],
        cc_addresses: list[str],
        bcc_addresses: list[str],
        subject: str,
        body_text: str,
        attachments: list[dict] | None = None,
    ) -> dict:
        action_map = {
            "reply": "createReply",
            "reply_all": "createReplyAll",
            "forward": "createForward",
        }
        action = action_map.get(mode)
        if not action:
            raise GraphSyncError("Unsupported mail action.")
        mailbox = quote(mailbox_email, safe="")
        message_id = quote(provider_message_id, safe="")
        safe_reply_html = html.escape(body_text).replace("\r\n", "\n").replace("\n", "<br>")
        reply_block = (
            '<div style="font-family:\'Segoe UI\',system-ui,sans-serif;font-size:14px;'
            f'line-height:1.6;color:#0f172a;">{safe_reply_html}</div>'
        )
        draft_url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{message_id}/{action}"
        try:
            draft = self._send_json(draft_url, "POST", {})
        except GraphSyncError as error:
            if "HTTP 403" not in str(error):
                raise
            # createReply/createReplyAll/createForward requires Mail.ReadWrite to create a draft.
            # Fall back to /sendMail when only Mail.Send Application permission is granted.
            send_mail_url = f"{GRAPH_ROOT}/users/{mailbox}/sendMail"
            message_payload: dict = {
                "subject": subject,
                "body": {"contentType": "HTML", "content": reply_block},
                "toRecipients": [{"emailAddress": {"address": addr}} for addr in to_addresses if addr],
                "ccRecipients": [{"emailAddress": {"address": addr}} for addr in cc_addresses if addr],
                "bccRecipients": [{"emailAddress": {"address": addr}} for addr in bcc_addresses if addr],
            }
            if attachments:
                message_payload["attachments"] = [
                    {
                        "@odata.type": "#microsoft.graph.fileAttachment",
                        "name": item["name"],
                        "contentType": item.get("contentType") or "application/octet-stream",
                        "contentBytes": item["contentBytes"],
                    }
                    for item in attachments
                ]
            try:
                self._send_json(
                    send_mail_url,
                    "POST",
                    {"message": message_payload, "saveToSentItems": True},
                    allow_empty=True,
                )
            except GraphSyncError as send_error:
                if "HTTP 403" in str(send_error):
                    self._raise_send_forbidden(send_error)
                raise
            return {
                "draftId": None,
                "internetMessageId": None,
                "conversationId": None,
                "sentVia": "sendMail",
            }

        draft_id = draft.get("id")
        if not isinstance(draft_id, str) or not draft_id:
            raise GraphSyncError("Microsoft Graph did not return a reply draft ID.")

        existing_body = ""
        draft_body = draft.get("body")
        if isinstance(draft_body, dict) and isinstance(draft_body.get("content"), str):
            existing_body = draft_body["content"]
        combined_html = reply_block + (f"<br>{existing_body}" if existing_body else "")
        encoded_draft_id = quote(draft_id, safe="")
        patch_url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{encoded_draft_id}"
        patch_payload = {
            "subject": subject,
            "toRecipients": [{"emailAddress": {"address": addr}} for addr in to_addresses if addr],
            "ccRecipients": [{"emailAddress": {"address": addr}} for addr in cc_addresses if addr],
            "bccRecipients": [{"emailAddress": {"address": addr}} for addr in bcc_addresses if addr],
            "body": {"contentType": "HTML", "content": combined_html},
        }
        self._send_json(patch_url, "PATCH", patch_payload)

        if attachments:
            att_url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{encoded_draft_id}/attachments"
            for item in attachments:
                self._send_json(att_url, "POST", {
                    "@odata.type": "#microsoft.graph.fileAttachment",
                    "name": item["name"],
                    "contentType": item.get("contentType") or "application/octet-stream",
                    "contentBytes": item["contentBytes"],
                })

        send_url = f"{GRAPH_ROOT}/users/{mailbox}/messages/{encoded_draft_id}/send"
        try:
            self._send_json(send_url, "POST", {}, allow_empty=True)
        except GraphSyncError as send_error:
            if "HTTP 403" in str(send_error):
                self._raise_send_forbidden(send_error)
            raise
        return {
            "draftId": draft_id,
            "internetMessageId": draft.get("internetMessageId"),
            "conversationId": draft.get("conversationId"),
        }

    def test_mailbox_access(self, mailbox_email: str, folder_id: str) -> dict:
        mailbox = quote(mailbox_email, safe="")
        folder = quote(folder_id, safe="")
        url = f"{GRAPH_ROOT}/users/{mailbox}/mailFolders/{folder}"
        self._validate_graph_url(url)
        request = Request(url, headers={
            "Authorization": f"Bearer {self._get_token()}",
            "Accept": "application/json",
            "Prefer": 'IdType="ImmutableId"',
        })
        folder_payload = self._read_json(request, retry=True)
        if not isinstance(folder_payload, dict) or not isinstance(folder_payload.get("id"), str):
            raise GraphSyncError("Microsoft Graph did not return a valid folder.")

        delta_url = (
            f"{GRAPH_ROOT}/users/{mailbox}/mailFolders/{folder}/messages/delta"
            "?$select=id"
        )
        self._validate_graph_url(delta_url)
        delta_request = Request(delta_url, headers={
            "Authorization": f"Bearer {self._get_token()}",
            "Accept": "application/json",
            "Prefer": 'IdType="ImmutableId", odata.maxpagesize=1',
        })
        delta_payload = self._read_json(delta_request, retry=True)
        if not isinstance(delta_payload.get("value"), list):
            raise GraphSyncError("Microsoft Graph did not return a valid delta response.")
        return {
            "folderId": folder_payload.get("id"),
            "folderName": folder_payload.get("displayName") or folder_id,
            "messageReadAccess": True,
        }

    def list_child_folders(self, mailbox_email: str, folder_id: str) -> list[dict]:
        mailbox = quote(mailbox_email, safe="")
        collected: list[dict] = []
        seen: set[str] = set()
        queue: list[tuple[str, str]] = [(folder_id, "")]

        while queue:
            current_id, parent_path = queue.pop(0)
            encoded_folder = quote(current_id, safe="")
            query = urlencode({"$select": "id,displayName,childFolderCount", "$top": "100"})
            url: str | None = f"{GRAPH_ROOT}/users/{mailbox}/mailFolders/{encoded_folder}/childFolders?{query}"

            while url:
                self._validate_graph_url(url)
                request = Request(url, headers={
                    "Authorization": f"Bearer {self._get_token()}",
                    "Accept": "application/json",
                    "Prefer": 'IdType="ImmutableId"',
                })
                payload = self._read_json(request, retry=True)
                folders = payload.get("value")
                if not isinstance(folders, list):
                    raise GraphSyncError("Microsoft Graph returned an invalid childFolders response.")
                for item in folders:
                    if not isinstance(item, dict):
                        continue
                    sub_id = item.get("id")
                    if not isinstance(sub_id, str) or not sub_id or sub_id in seen:
                        continue
                    seen.add(sub_id)
                    raw_name = item.get("displayName")
                    display_name = raw_name.strip() if isinstance(raw_name, str) and raw_name.strip() else sub_id
                    full_name = f"{parent_path}/{display_name}" if parent_path else display_name
                    collected.append({
                        "id": sub_id,
                        "displayName": full_name[:160],
                    })
                    if item.get("childFolderCount", 0) > 0:
                        queue.append((sub_id, full_name))
                next_link = payload.get("@odata.nextLink")
                url = next_link if isinstance(next_link, str) and next_link else None

        return collected

    def list_folder_message_ids(
        self,
        mailbox_email: str,
        folder_id: str,
        initial_sync_from: datetime | None = None,
    ) -> set[str]:
        mailbox = quote(mailbox_email, safe="")
        encoded_folder = quote(folder_id, safe="")
        params = {"$select": "id", "$top": "200"}
        if initial_sync_from is not None:
            sync_dt = (
                initial_sync_from.replace(tzinfo=timezone.utc)
                if initial_sync_from.tzinfo is None
                else initial_sync_from.astimezone(timezone.utc)
            )
            params["$filter"] = f"receivedDateTime ge {sync_dt.isoformat().replace('+00:00', 'Z')}"
        url: str | None = f"{GRAPH_ROOT}/users/{mailbox}/mailFolders/{encoded_folder}/messages?{urlencode(params)}"
        ids: set[str] = set()
        while url:
            self._validate_graph_url(url)
            request = Request(url, headers={
                "Authorization": f"Bearer {self._get_token()}",
                "Accept": "application/json",
                "Prefer": 'IdType="ImmutableId"',
            })
            payload = self._read_json(request, retry=True)
            messages = payload.get("value")
            if not isinstance(messages, list):
                raise GraphSyncError("Microsoft Graph returned an invalid folder messages response.")
            for item in messages:
                if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"]:
                    ids.add(item["id"])
            next_link = payload.get("@odata.nextLink")
            url = next_link if isinstance(next_link, str) and next_link else None
        return ids


def _parse_received_at(value) -> datetime:
    if not isinstance(value, str):
        raise GraphSyncError("A Graph message has no valid receivedDateTime.")
    try:
        received_at = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise GraphSyncError("A Graph message has an invalid receivedDateTime.") from error
    if received_at.tzinfo is None:
        raise GraphSyncError("A Graph message receivedDateTime must include a timezone.")
    return received_at.astimezone(timezone.utc)


def _resolve_received_at(message: dict, fallback_now: datetime | None = None) -> datetime:
    for field in ("receivedDateTime", "sentDateTime", "createdDateTime", "lastModifiedDateTime"):
        value = message.get(field)
        if value is None:
            continue
        try:
            return _parse_received_at(value)
        except GraphSyncError:
            continue
    if fallback_now is not None:
        resolved = fallback_now if fallback_now.tzinfo is not None else fallback_now.replace(tzinfo=timezone.utc)
        LOGGER.warning(
            "Graph message %s has no valid timestamp; falling back to sync time.",
            message.get("id"),
        )
        return resolved.astimezone(timezone.utc)
    raise GraphSyncError("A Graph message has no valid receivedDateTime.")


def _message_provider_id(message: dict) -> str:
    provider_id = message.get("id")
    if not isinstance(provider_id, str) or not provider_id or len(provider_id) > 512:
        raise GraphSyncError("A Graph message has an invalid provider message ID.")
    return provider_id


def _join_recipient_addresses(message: dict, key: str, fallback: str | None = None) -> str:
    if key not in message:
        return fallback or ""
    items = message.get(key)
    if not isinstance(items, list):
        return ""
    parts: list[str] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        email_obj = item.get("emailAddress")
        if not isinstance(email_obj, dict):
            continue
        addr = str(email_obj.get("address") or "").strip()
        name = str(email_obj.get("name") or "").strip()
        if addr:
            parts.append(f"{name} <{addr}>" if name and name.lower() != addr.lower() else addr)
    return ", ".join(parts)[:2000]


def _message_metadata(
    message: dict,
    existing: Delivery | None = None,
    fallback_now: datetime | None = None,
) -> dict:
    provider_id = _message_provider_id(message)
    if existing is not None and provider_id != existing.provider_message_id:
        raise GraphSyncError("Microsoft Graph returned a different message during metadata lookup.")
    subject = message.get("subject", existing.subject if existing else "")
    if subject is None:
        subject = ""
    if not isinstance(subject, str) or len(subject) > 998:
        raise GraphSyncError("A Graph message has an invalid subject.")
    if "from" in message:
        sender = message.get("from") or {}
        email_address = sender.get("emailAddress") or {} if isinstance(sender, dict) else {}
        sender_name = email_address.get("name")
        if sender_name is None:
            sender_name = ""
        sender_address = email_address.get("address")
        if sender_address is None:
            sender_address = ""
    else:
        sender_name = existing.sender_name if existing else ""
        sender_address = existing.sender_address if existing else ""
    if not isinstance(sender_name, str) or len(sender_name) > 200:
        raise GraphSyncError("A Graph message has an invalid sender name.")
    if not isinstance(sender_address, str) or len(sender_address) > 254:
        raise GraphSyncError("A Graph message has an invalid sender address.")
    outlook_url = message.get("webLink", existing.outlook_url if existing else None)
    if outlook_url is not None and (not isinstance(outlook_url, str) or len(outlook_url) > 2048):
        raise GraphSyncError("A Graph message has an invalid Outlook link.")
    is_read = message.get("isRead", existing.is_read if existing else False)
    if is_read is None:
        is_read = existing.is_read if existing else False
    if not isinstance(is_read, bool):
        raise GraphSyncError("A Graph message has an invalid read state.")
    return {
        "provider_message_id": provider_id,
        "subject": subject,
        "sender_name": sender_name,
        "sender_address": sender_address,
        "to_recipients": _join_recipient_addresses(
            message, "toRecipients", existing.to_recipients if existing else ""
        ),
        "cc_recipients": _join_recipient_addresses(
            message, "ccRecipients", existing.cc_recipients if existing else ""
        ),
        "received_at": existing.received_at if existing else _resolve_received_at(
            message, fallback_now=fallback_now
        ),
        "is_read": is_read,
        "outlook_url": outlook_url,
    }


def _update_delivery_metadata(delivery: Delivery, metadata: dict) -> None:
    delivery.subject = metadata["subject"]
    delivery.sender_name = metadata["sender_name"]
    delivery.sender_address = metadata["sender_address"]
    delivery.to_recipients = metadata["to_recipients"]
    delivery.cc_recipients = metadata["cc_recipients"]
    delivery.is_read = metadata["is_read"]
    delivery.outlook_url = metadata["outlook_url"]


def sync_folder(
    session: Session,
    graph_client: GraphClient,
    cursor: GraphSyncCursor,
    now: datetime | None = None,
) -> int:
    mailbox = cursor.mailbox
    synced_at = now or utc_now()
    inserted_count = 0

    for messages, next_link, delta_link in graph_client.delta_pages(
        mailbox.email, cursor.folder_id, cursor.delta_link, cursor.initial_sync_from
    ):
        received_deliveries = []
        added_by_provider_id = {}
        for message in messages:
            if "@removed" in message:
                removed_id = message.get("id")
                if isinstance(removed_id, str) and removed_id:
                    removed_delivery = session.scalar(select(Delivery).where(
                        Delivery.mailbox_id == mailbox.id,
                        Delivery.provider_message_id == removed_id,
                    ))
                    if removed_delivery is not None and removed_delivery.deleted_at is None:
                        removed_delivery.deleted_at = synced_at
                        removed_delivery.deleted_by = "mailbox_sync_removed"
                continue
            provider_id = _message_provider_id(message)
            if provider_id in added_by_provider_id:
                delivery = added_by_provider_id[provider_id]
                _update_delivery_metadata(
                    delivery,
                    _message_metadata(message, existing=delivery),
                )
                delivery.folder_name = cursor.folder_name
                continue
            existing = session.scalar(select(Delivery).where(
                Delivery.mailbox_id == mailbox.id,
                Delivery.provider_message_id == provider_id,
            ))
            if existing:
                _update_delivery_metadata(
                    existing,
                    _message_metadata(message, existing=existing),
                )
                existing.folder_name = cursor.folder_name
                existing.deleted_at = None
                existing.deleted_by = None
                continue

            if message.get("isDraft") is True:
                continue

            try:
                _parse_received_at(message.get("receivedDateTime"))
            except GraphSyncError:
                message = graph_client.get_message(mailbox.email, provider_id)
                if _message_provider_id(message) != provider_id:
                    raise GraphSyncError(
                        "Microsoft Graph returned a different message during metadata lookup."
                    )
                if message.get("isDraft") is True:
                    continue
            metadata = _message_metadata(message, fallback_now=synced_at)
            received_at = metadata.pop("received_at")
            delivery = Delivery(
                id=str(uuid4()),
                mailbox_id=mailbox.id,
                received_at=received_at,
                captured_at=synced_at,
                due_at=received_at + timedelta(seconds=mailbox.ack_sla_seconds),
                alert_due_at=received_at + timedelta(seconds=mailbox.supervisor_alert_seconds),
                alert_repeat_seconds=mailbox.alert_repeat_seconds,
                status="pending",
                version=1,
                reopen_cycle=0,
                folder_name=cursor.folder_name,
                **metadata,
            )
            session.add(delivery)
            received_deliveries.append(delivery)
            added_by_provider_id[provider_id] = delivery

        if received_deliveries:
            record_deliveries_received(session, received_deliveries, "microsoft_graph_sync")
            inserted_count += len(received_deliveries)
        else:
            session.commit()

        if next_link:
            continue
        if not delta_link:
            raise GraphSyncError("Microsoft Graph delta response did not include a deltaLink.")
        cursor.delta_link = delta_link
        cursor.last_successful_sync_at = synced_at
        cursor.last_error = None
        mailbox.last_successful_sync_at = synced_at
        mailbox.health_status = "healthy"
        session.commit()

    return inserted_count


def _record_sync_error(session: Session, cursor_id: str, error: GraphSyncError) -> None:
    cursor = session.scalar(
        select(GraphSyncCursor).options(joinedload(GraphSyncCursor.mailbox)).where(
            GraphSyncCursor.id == cursor_id
        )
    )
    if cursor is None:
        raise RuntimeError(f"Graph sync cursor {cursor_id} disappeared during sync.")
    cursor.last_error = str(error)[:1000]
    cursor.mailbox.health_status = "error"
    session.commit()


def discover_subfolder_cursors(
    session: Session,
    graph_client: GraphClient,
    parent_cursor: GraphSyncCursor,
) -> list[GraphSyncCursor]:
    subfolders = graph_client.list_child_folders(
        parent_cursor.mailbox.email,
        parent_cursor.folder_id,
    )
    if not subfolders:
        return []
    existing_ids = set(session.scalars(
        select(GraphSyncCursor.folder_id).where(
            GraphSyncCursor.mailbox_id == parent_cursor.mailbox_id
        )
    ).all())
    created: list[GraphSyncCursor] = []
    for sub in subfolders:
        if sub["id"] in existing_ids:
            continue
        cursor = GraphSyncCursor(
            id=str(uuid4()),
            mailbox_id=parent_cursor.mailbox_id,
            folder_id=sub["id"],
            folder_name=sub["displayName"],
            initial_sync_from=parent_cursor.initial_sync_from,
            enabled=True,
            include_subfolders=False,
        )
        session.add(cursor)
        created.append(cursor)
        existing_ids.add(sub["id"])
    if created:
        session.commit()
    return created


def reconcile_mailbox_deliveries(
    session: Session,
    graph_client: GraphClient,
    mailbox_id: str,
    now: datetime | None = None,
) -> dict[str, int]:
    current_now = now or utc_now()
    cursors = session.scalars(
        select(GraphSyncCursor)
        .options(joinedload(GraphSyncCursor.mailbox))
        .where(GraphSyncCursor.mailbox_id == mailbox_id, GraphSyncCursor.enabled.is_(True))
    ).all()
    if not cursors:
        return {"updatedFolders": 0, "softDeleted": 0}

    folder_by_msg_id: dict[str, str] = {}
    min_sync_from: datetime | None = None
    for cursor in cursors:
        sync_from = (
            cursor.initial_sync_from.replace(tzinfo=timezone.utc)
            if cursor.initial_sync_from.tzinfo is None
            else cursor.initial_sync_from.astimezone(timezone.utc)
        )
        if min_sync_from is None or sync_from < min_sync_from:
            min_sync_from = sync_from
        msg_ids = graph_client.list_folder_message_ids(
            cursor.mailbox.email,
            cursor.folder_id,
            cursor.initial_sync_from,
        )
        for msg_id in msg_ids:
            folder_by_msg_id[msg_id] = cursor.folder_name

    deliveries = session.scalars(
        select(Delivery).where(
            Delivery.mailbox_id == mailbox_id,
            Delivery.deleted_at.is_(None),
        )
    ).all()

    updated_folders = 0
    soft_deleted = 0
    deleted_ids: list[str] = []
    for delivery in deliveries:
        if not delivery.provider_message_id:
            continue
        live_folder = folder_by_msg_id.get(delivery.provider_message_id)
        if live_folder is not None:
            if delivery.folder_name != live_folder:
                delivery.folder_name = live_folder
                updated_folders += 1
        else:
            rec_at = (
                delivery.received_at.replace(tzinfo=timezone.utc)
                if delivery.received_at.tzinfo is None
                else delivery.received_at.astimezone(timezone.utc)
            )
            if min_sync_from is None or rec_at >= min_sync_from:
                delivery.deleted_at = current_now
                delivery.deleted_by = "mailbox_sync_reconciled"
                soft_deleted += 1
                deleted_ids.append(delivery.id)

    if deleted_ids:
        schedules = session.scalars(
            select(AlertSchedule).where(
                AlertSchedule.delivery_id.in_(deleted_ids),
                AlertSchedule.status.in_(("pending", "retrying")),
            )
        ).all()
        for schedule in schedules:
            schedule.status = "cancelled"
            schedule.updated_at = current_now

    if updated_folders or soft_deleted:
        session.commit()
    return {"updatedFolders": updated_folders, "softDeleted": soft_deleted}


def run_sync_cycle(graph_client: GraphClient) -> None:
    with SessionLocal() as session:
        parent_cursors = session.scalars(
            select(GraphSyncCursor)
            .options(joinedload(GraphSyncCursor.mailbox))
            .join(GraphSyncCursor.mailbox)
            .where(
                GraphSyncCursor.enabled.is_(True),
                GraphSyncCursor.include_subfolders.is_(True),
                Mailbox.enabled.is_(True),
                Mailbox.deleted_at.is_(None),
            )
        ).all()
        for parent in parent_cursors:
            try:
                discover_subfolder_cursors(session, graph_client, parent)
            except GraphSyncError as error:
                session.rollback()
                LOGGER.warning(
                    "Subfolder discovery failed for mailbox %s folder %s: %s",
                    parent.mailbox.email,
                    parent.folder_name,
                    error,
                )

        cursors = session.scalars(
            select(GraphSyncCursor)
            .options(joinedload(GraphSyncCursor.mailbox))
            .join(GraphSyncCursor.mailbox)
            .where(
                GraphSyncCursor.enabled.is_(True),
                Mailbox.enabled.is_(True),
                Mailbox.deleted_at.is_(None),
            )
            .order_by(GraphSyncCursor.mailbox_id, GraphSyncCursor.folder_id)
        ).all()
        for cursor in cursors:
            cursor_id = cursor.id
            try:
                count = sync_folder(session, graph_client, cursor)
                LOGGER.info(
                    "Synced %s messages for mailbox %s folder %s",
                    count,
                    cursor.mailbox.email,
                    cursor.folder_name,
                )
            except GraphSyncError as error:
                session.rollback()
                _record_sync_error(session, cursor_id, error)
                LOGGER.error(
                    "Graph sync failed for mailbox %s folder %s: %s",
                    cursor.mailbox.email,
                    cursor.folder_name,
                    error,
                )

        synced_mailbox_ids = list({cursor.mailbox_id for cursor in cursors})
        for mb_id in synced_mailbox_ids:
            try:
                reconcile_mailbox_deliveries(session, graph_client, mb_id)
            except GraphSyncError as error:
                session.rollback()
                LOGGER.warning(
                    "Folder/deletion reconciliation failed for mailbox %s: %s",
                    mb_id,
                    error,
                )

        try:
            dispatch_due_alerts(session, graph_client=graph_client)
        except Exception as error:  # noqa: BLE001
            session.rollback()
            LOGGER.warning("Alert dispatch failed: %s", error)


def run_worker(
    stop_event: threading.Event | None = None,
    raise_on_lock_conflict: bool = True,
    settings_loader=None,
) -> None:
    if engine.dialect.name != "postgresql":
        raise RuntimeError("The Microsoft Graph worker requires PostgreSQL.")
    lock_connection = engine.connect()
    lock_key = 7310923481027
    acquired = lock_connection.exec_driver_sql(
        "SELECT pg_try_advisory_lock(%s)", (lock_key,)
    ).scalar()
    if not acquired:
        lock_connection.close()
        if raise_on_lock_conflict:
            raise RuntimeError("Another Microsoft Graph sync worker is already running.")
        LOGGER.info("Another Microsoft Graph sync worker is already running; skipping embedded worker.")
        return
    LOGGER.info("Microsoft Graph sync worker started.")
    graph_client: GraphClient | None = None
    active_signature: tuple[str, str, str, int] | None = None
    try:
        while not (stop_event and stop_event.is_set()):
            settings = settings_loader() if settings_loader is not None else GraphSettings.from_env()
            if settings is None:
                wait_seconds = 30
            else:
                signature = (
                    settings.tenant_id,
                    settings.client_id,
                    settings.client_secret,
                    settings.interval_seconds,
                )
                if graph_client is None or signature != active_signature:
                    graph_client = GraphClient(settings)
                    active_signature = signature
                try:
                    run_sync_cycle(graph_client)
                except Exception:
                    LOGGER.exception("Unexpected error during Microsoft Graph sync cycle.")
                wait_seconds = settings.interval_seconds
            if stop_event is not None:
                stop_event.wait(wait_seconds)
            else:
                time.sleep(wait_seconds)
    finally:
        lock_connection.exec_driver_sql("SELECT pg_advisory_unlock(%s)", (lock_key,))
        lock_connection.close()


if __name__ == "__main__":
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
    run_worker()
