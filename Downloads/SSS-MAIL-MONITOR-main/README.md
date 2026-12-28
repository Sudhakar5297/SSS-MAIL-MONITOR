# SYSNET ONE | Mail Monitoring Centre

A full-stack mail-monitoring prototype for approved Microsoft 365 source mailboxes.

- **Frontend:** React 19 + Vite 8 dashboard
- **API:** FastAPI + SQLAlchemy
- **Database:** PostgreSQL 16 (`mail_monitor` schema)
- **Ingestion:** Independent Microsoft Graph delta-sync worker
- **Authentication:** Microsoft Entra ID, or temporary local login for development

The application tracks message metadata, mailbox health, acknowledgement SLA status, explicit portal acknowledgements, supervisor reopen actions, and immutable audit history. It does not store message bodies or attachments.

> The repository is not production-ready. Production startup is intentionally disabled until Graph integration, mailbox authorization, and operational controls are completed.

## What is implemented

- Dashboard, mailbox, pending delivery, acknowledgement, reopen, and audit-history views
- Full dashboard shell with zero-state setup guidance when no mailbox grants exist
- Professional dashboard header, source-health status, accurate alerts, and mailbox filter/sort controls
- Database-backed Settings and functional Mailbox Connector onboarding with Graph access testing
- Microsoft Entra RS256 token validation and database-backed mailbox grants
- Application RBAC with editable system/custom roles, feature permissions, and named-principal assignments
- Five-level role hierarchy: Super Administrator, Administrator, Supervisor, Engineer, and Management TV
- Temporary username/password login for local development only
- Database-backed direct-user creation and login through Settings → Users
- Redesigned local/Entra sign-in screen with password visibility and authentication status feedback
- Secure forgot-password view with Microsoft recovery handoff and local-admin guidance
- Explicit acknowledgement by a named user; Outlook activity or replies do not acknowledge a delivery
- Per-mailbox Graph delta cursors with bounded initial sync and a PostgreSQL advisory lock
- Metadata-only Graph ingestion (`id`, `subject`, `from`, `receivedDateTime`, `isRead`, and `webLink`)
- Independent delivery records when the same message appears in multiple monitored mailboxes
- Pagination, optimistic concurrency, acknowledgement idempotency, and audit events
- Durable escalation schedules, acknowledgement cancellation, reopen cycles, and retryable provider dispatch
- Empty database on a fresh migration; no synthetic messages or simulation controls

## Repository layout

```text
backend/
  app/
    main.py             FastAPI routes and dashboard logic
    auth.py             Entra and local authentication
    authorization.py    Mailbox grant resolution
    graph_sync.py       Microsoft Graph delta worker
    database.py         SQLAlchemy/PostgreSQL setup
    models.py           Database models
    schemas.py          Request schemas
    workflow.py         Acknowledgement and reopen workflow
  alembic/             Database migrations
  tests/               Backend unit tests
frontend/
  src/
    App.jsx             Main dashboard application
    api/               API client
    auth/              Entra and local auth clients
    components/        Dashboard views and controls
docs/
  uat-demo-deployment-specification.md
```

## Requirements

- Python 3.11+
- Node.js 20.19+ or 22.12+
- PostgreSQL 16 (directly installed local server or a separately managed server)
- Microsoft Entra tenant for shared or UAT environments

## Local development

The API and frontend run separately. The API uses `backend/.env`; the frontend uses `frontend/.env`.

### 1. Configure environment files

From the repository root:

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

Edit `backend/.env` with PostgreSQL settings. For temporary local login, set:

```dotenv
APP_ENV=development
AUTH_MODE=local
LOCAL_AUTH_USERNAME=local-dev
LOCAL_AUTH_PASSWORD=REPLACE_WITH_PRIVATE_PASSWORD
LOCAL_AUTH_SIGNING_KEY=REPLACE_WITH_RANDOM_VALUE_AT_LEAST_32_BYTES
LOCAL_AUTH_DISPLAY_NAME=Local Development Operator
```

Generate a signing key with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Set `VITE_AUTH_MODE=local` in `frontend/.env` for the local login mode. Restart both processes after changing environment files.

### 2. Start PostgreSQL

Start the local PostgreSQL 16 service using your operating system's service manager or pgAdmin.

Create the database and role specified in `backend/.env`, or use an existing local PostgreSQL database. The default local URL is bound to `127.0.0.1` and is intended for development only.

### 3. Install and start the API

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
Set-Location backend
python -m alembic upgrade head
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file .env
```

The API is available at `http://127.0.0.1:8000`; OpenAPI documentation is at `http://127.0.0.1:8000/docs`.

### 4. Install and start the frontend

In a second terminal:

```powershell
Set-Location frontend
npm install
npm run dev
```

Vite serves the UI at `http://localhost:5173` and proxies `/api` requests to the API.

## Authentication and authorization

### Temporary local authentication

Local auth is available only when `APP_ENV=development` and `AUTH_MODE=local`. It creates a short-lived signed token for the configured username. It:

- Does not require an Entra tenant
- Does not bypass mailbox grants
- Must not be exposed to a shared network or used for UAT/production

The local identity has no mailbox access until matching database grants are provisioned.

### Microsoft Entra

For shared environments, register separate single-tenant applications:

1. **API app:** expose the delegated `access_as_user` scope.
2. **SPA app:** configure the exact local/UAT redirect URI and delegated permission for the API scope.

Backend settings:

```dotenv
AUTH_MODE=entra
ENTRA_TENANT_ID=REPLACE_WITH_TENANT_UUID
ENTRA_API_AUDIENCE=REPLACE_WITH_API_APP_CLIENT_ID
ENTRA_API_SCOPE=access_as_user
```

Frontend build settings:

```dotenv
VITE_AUTH_MODE=entra
VITE_ENTRA_TENANT_ID=REPLACE_WITH_TENANT_UUID
VITE_ENTRA_CLIENT_ID=REPLACE_WITH_SPA_APP_CLIENT_ID
VITE_ENTRA_API_SCOPE=api://REPLACE_WITH_API_APP_CLIENT_ID/access_as_user
VITE_ENTRA_REDIRECT_URI=https://sysnet-mail-uat.example.internal
```

The API validates RS256 signatures, issuer, audience, tenant, token version, expiry, and delegated scope. It applies database-backed user/group grants to mailbox views and actions.

Supported roles are `engineer`, `supervisor`, `admin`, and `management_tv`. Engineers can acknowledge; supervisors and admins can reopen. History is restricted to a supervisor/admin's full scope or an engineer's own actions.

Group grants require group IDs in the signed API token's `groups` claim. Group-overage resolution is not implemented.

## Microsoft Graph sync worker

The worker is a separate process with its own environment file and Graph credentials:

```powershell
Copy-Item backend\.env.worker.example backend\.env.worker
Set-Location backend
python -m app.graph_sync
```

`backend/.env.worker` contains the worker's private PostgreSQL URL and:

```dotenv
GRAPH_TENANT_ID=REPLACE_WITH_TENANT_UUID
GRAPH_CLIENT_ID=REPLACE_WITH_INGESTION_APP_CLIENT_ID
GRAPH_CLIENT_SECRET=PROVIDE_FROM_SECRET_MANAGER
GRAPH_POLL_INTERVAL_SECONDS=60
```

The worker:

- Uses a separate confidential application credential
- Requires PostgreSQL and refuses to run against SQLite
- Uses a PostgreSQL advisory lock so only one worker instance advances cursors
- Processes enabled rows in `mail_monitor.graph_sync_cursors`
- Uses an explicit `initial_sync_from` timestamp for the first bounded delta
- Stores opaque Graph delta links for subsequent syncs
- Updates mailbox health and records per-cursor errors
- Does not retrieve or store message bodies, attachments, or full headers

Provision each mailbox/folder and its initial timestamp through an approved database process. A first delta is limited by Microsoft Graph's 5,000-message filtered-delta cap; validate mailbox volume and the selected historical range before enabling it.

Never put the ingestion secret in the API environment or any `VITE_` frontend variable.

## Database and migrations

The API uses PostgreSQL with the `mail_monitor` schema. Apply migrations before starting the API:

```powershell
Set-Location backend
python -m alembic upgrade head
```

Migrations are not run automatically at application startup.

SQLite is used only by isolated unit tests and optional one-off development. The Graph worker requires PostgreSQL.

## API overview

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/v1/health/live` | Process liveness |
| `GET` | `/api/v1/health/ready` | Database and source readiness |
| `POST` | `/api/v1/auth/local/login` | Temporary local login |
| `POST` | `/api/v1/auth/local/users` | Create a direct local user |
| `GET` | `/api/v1/auth/local/users` | List direct local users |
| `GET` | `/api/v1/dashboard` | Scoped dashboard summary |
| `GET` | `/api/v1/mailboxes` | Scoped mailbox inventory |
| `GET` | `/api/v1/mailboxes/{mailbox_id}` | Scoped mailbox details |
| `GET` | `/api/v1/deliveries` | Pending/acknowledged delivery list |
| `POST` | `/api/v1/deliveries/{delivery_id}/ack` | Explicit acknowledgement |
| `POST` | `/api/v1/deliveries/{delivery_id}/reopen` | Supervisor/admin reopen |
| `GET` | `/api/v1/history` | Scoped audit history |
| `GET` | `/api/v1/settings` | Scoped application settings |
| `PUT` | `/api/v1/settings` | Update application settings |
| `GET` | `/api/v1/rbac/catalog` | Roles, feature permissions, and principals |
| `POST` | `/api/v1/rbac/roles` | Create a custom role |
| `PUT` | `/api/v1/rbac/roles/{role_id}/permissions` | Update role permissions |
| `POST` | `/api/v1/rbac/principals` | Add a named principal |
| `POST` | `/api/v1/rbac/principals/{principal_id}/roles` | Assign a role |
| `GET` | `/api/v1/connectors/status` | Graph credential and mailbox status |
| `PUT` | `/api/v1/connectors/credentials` | Save protected worker Graph credentials |
| `POST` | `/api/v1/connectors/test` | Test Graph folder and delta access |
| `POST` | `/api/v1/connectors/mailboxes` | Configure a monitored mailbox and folder |

Protected routes require a bearer token. Mailbox data and actions are denied unless matching database grants exist.

## Checks

Frontend:

```powershell
Set-Location frontend
npm run lint
npm run build
```

Backend:

```powershell
python -m unittest discover -s backend\tests
```

The backend workflow tests use isolated SQLite databases.

## Current boundaries

- Mailbox onboarding, grant administration, and production operational controls are not implemented
- Exchange Application RBAC and Graph permissions must be validated administratively
- No approved Teams/email alert provider or scheduled dispatch process is configured
- No audited export endpoint is implemented
- `APP_ENV=production` deliberately prevents API startup
- The 15-minute default acknowledgement SLA is not an approved policy
- No scale, availability, recovery-time, or recovery-point targets have been benchmarked

For internal UAT topology, sizing, network, configuration, and deployment guidance, see [the UAT deployment specification](docs/uat-demo-deployment-specification.md).

## Start Backend
python -m alembic upgrade head
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 --env-file .env

## Start Frontend
cd frontend - install npm install if u are creating a new one
npm run dev