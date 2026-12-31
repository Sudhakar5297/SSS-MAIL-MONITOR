# SYSNET ONE | Mail Monitoring Centre

An enterprise mail SLA monitoring, escalation, and response platform for Microsoft 365 shared mailboxes.

- **Frontend:** React 19 (`^19.3.1`) + Vite 8 (`^8.4.3`) + Tailwind CSS 4 (`^4.3.5`) + Lucide React
- **API & Worker:** FastAPI (`0.168.4`) + Uvicorn (`0.58.0`) + SQLAlchemy (`2.1.10`) + Python 3.14+
- **Database:** PostgreSQL 19 (`sysnet_mail_monitor`, `mail_monitor` schema) + SQLite for isolated unit tests
- **Ingestion & Alerts:** Microsoft Graph delta-sync worker (`graph_sync.py`) + SMTP & Microsoft Teams escalation engine (`alerts_engine.py`)
- **Authentication:** Dual-mode Microsoft Entra ID (SSO + MFA `amr` claim) and Direct Username/Password authentication

The application monitors shared mailboxes (including all nested subfolders), enforces **10–20 minute Pending** and **≥ 20 minute Overdue (SLA Breached)** windows, supports in-app email reading, replying, forwarding, attachment downloads, and ticket creation, dispatches automated 5-minute repeat & L1/L2 supervisor escalation alerts via Mail (`.eml` attached) and Teams, tracks missed supervisor alerts, and maintains an immutable audit history.

---

## What is implemented

### Operations & Monitoring
- **Operations Dashboard (`DashboardView.jsx`)**: 5 clickable KPI cards (*Total Mailboxes*, *Received Today*, *Pending Emails*, *Overdue Emails*, *Connected*), Mailbox Status Overview with category filters, SLA risk sorting, and 30-second server polling (default timezone `Asia/Singapore`, configurable in Admin Settings).
- **Mailbox View (`MailboxView.jsx`)**: Responsive 2×4 filter bar (Search, Mailbox, Status, Connection, Date Range, From/To Time, Sort Arrival), Subfolder column, **Group Acknowledge** & **Group Delete** with row checkboxes, and soft-delete protection.
- **In-App Email Reader, Reply & Ticket Modal (`EmailReaderModal.jsx`)**:
  - Live on-demand fetch from Microsoft Graph (`GET /api/v1/deliveries/{id}/content`) without storing message bodies in PostgreSQL.
  - Protected/masked **Message ID** with Reveal & Copy controls.
  - **Reply**, **Reply All**, and **Forward** with auto-populated recipients, file attachments, and optional auto-acknowledge after send.
  - Received attachment viewer and direct download (`/attachments/{attachment_id}`).
  - **Create Ticket** action generating tracked `TKT-YYYYMMDD-XXXXXX` audit entries.
- **TV Display Wallboard (`TvDisplayView.jsx`)**: Read-only operations wallboard with live SLA risk status.

### SLA Breaches, Alerts & Escalations
- **SLA Timing Policy**:
  - `0–10 min`: Within SLA (`Within 10m`)
  - `10–20 min`: **Pending**
  - `≥ 20 min`: **Overdue (SLA Breached)**
- **Automated Escalation Engine (`alerts_engine.py`)**:
  - Dispatches branded HTML alert emails (with the original email attached as `.eml` via Graph `/$value`) and/or Microsoft Teams webhook cards to the **First-Level Supervisor** every **5 minutes** for unacknowledged overdue emails.
  - **3-Repeat Escalation**: Automatically escalates to the **Next Higher-Level Supervisor** after 3 unacknowledged repeat alerts.
  - **10-Alert Mailbox Escalation**: Automatically escalates to the **Next Higher-Level Supervisor** when a mailbox accumulates 10 supervisor alerts.
- **SLA Breaches (`SlaBreachesView.jsx`)**: Per-mailbox breach counts, longest breach duration, active overdue list with in-app Open & Acknowledge, and CSV export.
- **Alerts (`AlertsView.jsx`)**: Tracks dispatched alerts only (`dispatched_at IS NOT NULL`), including First-Level Supervisor, Higher-Level Supervisor escalation status, channel, repeats, alert duration, and time to fix.
- **Missed Alerts (`MissedAlertsView.jsx`)**: Tracks first-level supervisor alerts not acknowledged within **5 minutes** of dispatch, with a live red sidebar badge, **No. of Alerts** column, response delay metrics, and CSV export.
- **Reports (`ReportsView.jsx`)**: Interactive charts for mailbox SLA, pending/overdue trends, and CSV/printable exports.

### Administration, RBAC & Connector
- **History & Audit (`AuditHistoryView.jsx`)**: Immutable audit trail (*Received*, *Acknowledged*, *Reopened*, *Replied*, *Forwarded*, *Ticket Created*) with hover actor tooltips, read-only email viewer, supervisor Reopen with reason, and CSV export.
- **Mailbox Connector (`MailboxConnectorView.jsx`)**: 3 dedicated tabs:
  1. **Setup & Credentials**: Microsoft Graph app-only credentials + Mailbox/Subfolder onboarding with L1/L2 supervisor emails, alert channel (`Mail`, `Teams`, `Mail + Teams`), and Teams webhook override.
  2. **Mail SMTP & Teams Alerts**: SMTP host, port, credentials (saved in `backend/.env.worker`), STARTTLS toggle, default Teams webhook URL, and **Test SMTP**.
  3. **Connected Mailboxes**: Card-based management with Sync, Edit (thresholds, supervisors, channel, user assignments), Pause/Enable, Soft Delete, Restore, and Admin-only Permanent Delete.
- **Admin Settings & RBAC (`AdminView.jsx`, `UsersManagementView.jsx`, `SettingsView.jsx`)**: Customizable roles & permission matrix, direct/Entra user management & mailbox allotment, and application settings (timezone, retention, SLA defaults).
- **Authentication & Recovery (`SignInScreen.jsx`, `ForgotPasswordScreen.jsx`)**: Redesigned SYSNET ONE login and password-reset screens supporting Entra ID SSO + MFA, Direct Auth, and Dual Mode.

---

## Repository layout

```text
backend/
  app/
    main.py             FastAPI routes, dashboard, deliveries, RBAC, connector & alert APIs
    auth.py             Entra ID (RS256 + MFA) and Direct/Local authentication
    authorization.py    Role & mailbox grant resolution
    graph_sync.py       Microsoft Graph delta worker, subfolder sync & MIME (.eml) fetch
    alerts_engine.py    SMTP HTML + .eml attachment & Teams webhook escalation engine
    database.py         SQLAlchemy / PostgreSQL setup
    models.py           Database models (mail_monitor schema)
    schemas.py          Pydantic request/response schemas
    workflow.py         Acknowledgement and reopen state machine
  alembic/             Database migrations
  tests/               Backend unit tests (58 unittest cases)
frontend/
  src/
    App.jsx             Main application shell & 30-second poller
    api/               API client (mailMonitor.js)
    auth/              Entra MSAL & Direct auth clients
    utils/             Timezone & SLA timing helpers (emailTime.js)
    components/        Dashboard, MailboxView, EmailReaderModal, MissedAlertsView, etc.
docs/
  SYSNET_Mail_Monitor_Project_Documentation.xlsx
  uat-demo-deployment-specification.md
```

---

## Requirements

- **Python:** 3.11+ (tested on 3.14 / 3.15)
- **Node.js & npm:** Node.js 22+ / v26.13.1, npm 11.20.0
- **Database:** PostgreSQL 19 (local `127.0.0.1:5432` or managed server, DB `sysnet_mail_monitor`, schema `mail_monitor`)
- **Microsoft Entra ID:** App registration with `Mail.Read`, `Mail.ReadWrite`, and `Mail.Send` (Application permissions + Admin Consent / Exchange RBAC for Applications) for Graph ingestion, MIME fetch, and in-app replies

---

## Local development

### 1. Configure environment files

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item backend\.env.worker.example backend\.env.worker
Copy-Item frontend\.env.example frontend\.env
```

- `backend/.env` holds `DATABASE_URL` (`postgresql+psycopg://postgres:<password>@127.0.0.1:5432/sysnet_mail_monitor`), `AUTH_MODE` (`local`, `direct`, `entra`, or `dual`), and Entra/Direct auth keys.
- `backend/.env.worker` holds `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_POLL_INTERVAL_SECONDS`, and `SMTP_*` / `TEAMS_WEBHOOK_URL` (managed securely via the Mailbox Connector UI).

### 2. Start the backend API

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
Set-Location backend
python -m alembic upgrade head
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file .env
```

On PostgreSQL startup, `lifespan` also ensures any newly added tables/columns exist via `Base.metadata.create_all` and `ALTER TABLE IF EXISTS ... ADD COLUMN IF NOT EXISTS`.

### 3. Start the frontend

```powershell
Set-Location frontend
npm install
npm run dev
```

Vite serves the UI at `http://localhost:5173` and proxies `/api` requests to `http://127.0.0.1:8000`.

---

## Database Export & Restore

Export from PostgreSQL (`sysnet_mail_monitor`):

```bash
# Compressed backup (.dump)
pg_dump -h 127.0.0.1 -U postgres -d sysnet_mail_monitor -Fc -f sysnet_mail_monitor.dump

# Restore backup
pg_restore -h 127.0.0.1 -U postgres -d sysnet_mail_monitor --clean --if-exists sysnet_mail_monitor.dump
```

*(Also back up `backend/.env` and `backend/.env.worker`, which store Graph & SMTP credentials outside PostgreSQL.)*

---

## API overview

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/health/live`, `/ready` | Liveness & database readiness |
| `POST` | `/api/v1/auth/local/login`, `/users` | Direct/local login & user management |
| `GET` | `/api/v1/dashboard` | Scoped dashboard KPIs, mailbox stats & `missedAlertsCount` |
| `GET` | `/api/v1/deliveries` | Filtered email deliveries |
| `GET` | `/api/v1/deliveries/{id}/content` | Live Graph email body, Message ID & attachments |
| `GET` | `/api/v1/deliveries/{id}/attachments/{att_id}` | Download received email attachment |
| `POST` | `/api/v1/deliveries/{id}/reply` | Reply / Reply All / Forward via Microsoft Graph |
| `POST` | `/api/v1/deliveries/{id}/ticket` | Create tracked support ticket (`TKT-...`) |
| `POST` | `/api/v1/deliveries/{id}/ack`, `/reopen` | Explicit acknowledgement & supervisor reopen |
| `POST` | `/api/v1/deliveries/bulk-acknowledge`, `/bulk-delete` | Group acknowledge & group soft-delete |
| `DELETE` | `/api/v1/deliveries/{id}` | Soft delete (or permanent delete for Admin/Super Admin) |
| `GET` | `/api/v1/history` | Scoped immutable audit history |
| `GET` | `/api/v1/alerts`, `/api/v1/alerts/missed` | Dispatched alerts (L1/L2) & missed alerts (>5m) |
| `GET/PUT` | `/api/v1/connectors/smtp`, `POST .../test` | SMTP & Teams webhook config & test email |
| `GET/POST/PATCH/DELETE` | `/api/v1/connectors/mailboxes` | Onboard, edit, pause, soft-delete & restore mailboxes |
| `GET/POST/PUT/DELETE` | `/api/v1/rbac/*` | Roles, permissions & principal assignments |

---

## Verification Checks

**Backend (`unittest` — 58 tests):**

```powershell
backend\.venv\Scripts\python.exe -m unittest discover -s backend\tests
```

**Frontend (`oxlint` + `vite build`):**

```powershell
Set-Location frontend
npm run lint
npm run build
```

For UAT server deployment (`Nginx` + `systemd`), see [the UAT deployment specification](docs/uat-demo-deployment-specification.md) and [the project documentation workbook](docs/SYSNET_Mail_Monitor_Project_Documentation.xlsx).
