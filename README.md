# Field Inspection Management System

Offline-first inspection workflow for supervisors and field staff. The
application uses React/Vite, FastAPI, PostgreSQL, SQLAlchemy/Alembic, Dexie
(IndexedDB), and a PWA service worker. It does not use AI services or SQLite.

## What is included

- JWT sign-in/out, Argon2 password hashing, active-account checks, and
  server-enforced `supervisor` / `staff` authorization.
- Supervisor-managed users, sites, checklist templates, inspection
  assignments, review/correction, approved-record reopening, audit history,
  synchronization monitoring, conflict resolution, and CSV reports.
- Staff-only access to assigned inspections, local checklist drafts,
  observations, attachments, submission, and correction/resubmission.
- Per-user IndexedDB storage and an outbox with unique operation IDs,
  optimistic versions, retries, conflict preservation, and online,
  service-worker Background Sync, and foreground retry triggers.
- PostgreSQL migrations, persistent Compose volumes, and API readiness checks.

## Requirements

- Docker Desktop with Docker Compose
- Git (optional, for source control)
- A modern browser; installable/offline PWA features require localhost or HTTPS

## Run with Docker Compose (Windows PowerShell)

From the project directory:

```powershell
Copy-Item .env.example .env
```

Edit `.env` before starting. Set unique strong values for `POSTGRES_PASSWORD`,
`JWT_SECRET_KEY` (at least 32 characters), `PGADMIN_DEFAULT_PASSWORD`, and
`INITIAL_SUPERVISOR_PASSWORD` (at least 12 characters). The PostgreSQL password
in `DATABASE_URL` must match `POSTGRES_PASSWORD`. Keep `.env` private; it is
ignored by Git. The example uses the standard host ports 5432, 8000, 5173, and
5050; if any are occupied, change `POSTGRES_PORT`, `BACKEND_PORT`,
`FRONTEND_PORT`, and/or `PGADMIN_PORT`. When changing the frontend/API ports,
also update `CORS_ORIGINS` and `VITE_API_BASE_URL` to match.

Build and start all services:

```powershell
docker compose up --build -d
docker compose ps
```

The backend runs `alembic upgrade head` before starting. The initial migration
creates the PostgreSQL schema and the `supervisor` and `staff` roles. Once the
backend is healthy, create the first supervisor from the credentials in `.env`:

```powershell
docker compose exec backend python -m app.seed_admin
```

This command is safe to repeat; it will not create a duplicate account. The
seed command prints the account email, never its password.
Changing `INITIAL_SUPERVISOR_PASSWORD` after the account exists does not
silently replace its password. To explicitly apply a changed value and record
the reset in the audit log, run:

```powershell
docker compose exec backend python -m app.seed_admin --reset-password
```

Open the frontend at `http://localhost:5173`, the API at
`http://localhost:8000`, and pgAdmin at `http://localhost:5050`. In pgAdmin,
register a server with host `db`, port `5432`, and the database credentials
from `.env`. The API readiness endpoint is
`http://localhost:8000/health/ready`. OpenAPI docs are enabled when
`APP_ENV=development`; they are disabled by default in the Compose production
configuration.

Stop the services without deleting persistent data:

```powershell
docker compose down
```

To delete volumes and their database/uploads, use `docker compose down -v`
only when you intentionally want to erase that data.

## Local development

Copy and configure the root Compose environment as described above, then start
PostgreSQL:

```powershell
docker compose up -d db
```

For the backend, copy `backend\.env.example` to `backend\.env` and set a real
JWT secret plus a PostgreSQL URL pointing to `localhost` and the configured
host database port. Apply migrations and run the API:

```powershell
Copy-Item backend\.env.example backend\.env
python -m venv backend\.venv
backend\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
alembic -c backend\alembic.ini upgrade head
python -m uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

For the frontend, in another terminal:

```powershell
Set-Location frontend
npm ci
npm run dev
```

Set `VITE_API_BASE_URL` in `frontend\.env.local` if the API is not at
`http://localhost:8000`, and include the frontend origin in backend
`CORS_ORIGINS`.

## Deploy to Vercel

The root `vercel.json` configures separate Vercel Services for the Vite
frontend and FastAPI backend. Vercel Services are currently in beta. Add these
environment variables to the Vercel project for the environments you deploy:

- `DATABASE_URL`: the Neon PostgreSQL connection string, kept server-side.
- `JWT_SECRET_KEY`: a unique secret with at least 32 characters.
- `APP_ENV`: `production`.

The frontend build command in `vercel.json` sets `VITE_API_BASE_URL=/`, so API
requests use the same deployment origin instead of pointing at localhost.

The Neon database has to be migrated before the backend is deployed. Run
`alembic upgrade head` from the backend environment with `DATABASE_URL` set.
The current attachment implementation writes to local disk; Vercel function
storage is not durable, so configure persistent object storage before relying
on uploaded attachments in a deployed environment.

## Roles and inspection workflow

1. Sign in as the provisioned supervisor and create staff accounts, sites,
   templates, and assignments.
2. Staff sign in, open only their assigned inspections, save drafts, complete
   required checklist items, add observations/attachments, and submit.
3. Supervisors approve or return submissions with correction notes. Approved
   inspections remain locked until a supervisor explicitly reopens them with
   an audited reason.
4. Staff can resubmit corrected inspections. Important account and workflow
   actions are recorded in the audit history.

The backend resolves roles and ownership from the authenticated account; it
does not authorize based on role data sent by React. Staff cannot read another
inspector's assignments or use supervisor-only routes.

## Offline and synchronization behavior

- After sign-in, the browser caches only that account's authorized assignments,
  identity, and applicable templates. Inspection drafts and attachments are
  stored locally in IndexedDB and survive refreshes.
- Local writes happen before network requests. Outbox statuses are `pending`,
  `syncing`, `synced`, `failed`, or `conflict`. Failed operations retry with
  exponential backoff; operation IDs make replay idempotent.
- Online/offline events trigger refresh/sync. A 30-second foreground retry and
  Background Sync notification are fallbacks; actual request failures are
  handled even if `navigator.onLine` reports connected.
- If a token expires, pending work remains on the device and uploads pause
  until the user signs in again. Concurrent version changes are preserved as
  conflicts for supervisor review rather than silently overwritten.
- Install the PWA and load it once while online before field use. Browsers
  limit service workers and persistent storage to secure contexts (HTTPS or
  localhost); device/browser storage policies still apply, so maintain normal
  server backups.

## API areas

- `/api/auth`: login, logout, current account
- `/api/users`, `/api/sites`, `/api/templates`: supervisor administration
- `/api/inspections`: assignments, field work, review, corrections, reopening
- `/api/inspections/{id}/attachments`: validated, authorized file access
- `/api/sync`: idempotent offline operations, conflicts, and sync history
- `/api/dashboard`, `/api/reports`, `/api/audit`: role-scoped dashboard and
  supervisor reporting/audit views
- `/health` and `/health/ready`: liveness and PostgreSQL readiness

## Validation

Frontend:

```powershell
Set-Location frontend
npm test
npm run lint
npm run build
npm audit
```

Backend integration tests use a disposable PostgreSQL schema; they never use
SQLite. Start PostgreSQL and set `TEST_DATABASE_URL` and `DATABASE_URL` to a
test database the test account can create/drop schemas in. Set a non-placeholder
`JWT_SECRET_KEY` in the test process or `backend\.env`, then run:

```powershell
Set-Location backend
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q
```

The test suite covers role boundaries, assignment ownership, checklist
submission and approval, reopening, idempotent synchronization, and conflict
resolution. For a manual offline check, sign in as staff, open an assignment,
disconnect the network, save a draft and refresh, then reconnect and verify
that it synchronizes. Verify PostgreSQL records and audit/sync history in the
supervisor UI.

## Project structure

```text
field_inspection_system/
├── .env.example
├── docker-compose.yml
├── README.md
├── backend/
│   ├── app/
│   │   ├── routers/          # Auth, users, sites, inspections, sync, reports
│   │   ├── models.py         # PostgreSQL SQLAlchemy models
│   │   ├── schemas.py        # Pydantic request/response validation
│   │   ├── dependencies.py   # Authentication and role dependencies
│   │   └── seed_admin.py     # Initial supervisor provisioning
│   ├── migrations/versions/  # Alembic schema and default roles
│   ├── tests/                # PostgreSQL API workflow tests
│   ├── Dockerfile
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── auth/             # Session and offline identity restore
    │   ├── offline/          # Dexie database, outbox, retry/sync service
    │   ├── pages/            # Dashboard and inspection/admin screens
    │   └── components/
    ├── public/               # PWA icons and static assets
    ├── Dockerfile
    └── package.json
```
