# SplitVault Backend

Production-oriented FastAPI backend, Alembic/SQLAlchemy persistence layer, and Base Sepolia (`chainId: 84532`) event indexer for **SplitVault**.

## Local Development (Primary: Windows / Local SQLite, Optional: Linux / PostgreSQL)

### Option 1 (Primary) — Windows PowerShell

```powershell
cd backend
copy .env.example .env
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"

# Run Alembic migrations (defaults to local SQLite in .env.example)
.\.venv\Scripts\python.exe -m alembic upgrade head

# Start FastAPI server on http://localhost:8000
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### Option 2 (Optional) — Linux / WSL2 (PostgreSQL + On-Chain Signer + Indexer)

```bash
# Optional Linux / WSL2 local execution:
# cd backend
# cp .env.example .env
# # Uncomment the PostgreSQL DATABASE_URL lines in .env if using PostgreSQL
# python3 -m venv .venv-linux && source .venv-linux/bin/activate
# python -m pip install -e ".[dev]"
# alembic upgrade head
# uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
# python -m app.workers.indexer

# For Docker Compose, follow the separate instructions below.
```

### Option 3 — Docker Compose (local PostgreSQL)

Requires Docker with the Compose v2 plugin (Docker Desktop on Windows). From
`backend/`, create the Docker-specific environment file:

```powershell
Copy-Item docker.env.example .env.docker
python -c "import secrets; print(secrets.token_hex(24))"
notepad .env.docker
```

Set `POSTGRES_PASSWORD` to the generated URL-safe hex string (keep it private).
Retain the default user/database names, or use URL-safe names. On Linux use
`cp` and your preferred editor. Do not copy the SQLite `.env.example` for
Compose. Compose constructs both database URLs using the bundled `db` service;
it does not import the host's SQLite or Supabase URLs.

```bash
docker compose --env-file .env.docker config --quiet
docker compose --env-file .env.docker up --build -d api
docker compose --env-file .env.docker ps --all
```

Open `http://127.0.0.1:8000/api/v1/livez` and
`http://127.0.0.1:8000/api/v1/readyz`. Use `/docs` for the API reference.
PostgreSQL and the migration service start automatically before the API.
The API listens on loopback only; PostgreSQL has no published port.
No wallet credentials or RPC access are needed for these probes.

To start the event indexer as well, first configure deployed testnet contract
addresses, RPC URL and deployment start block in `.env.docker`:

```bash
docker compose --env-file .env.docker up --build -d indexer
docker compose --env-file .env.docker logs --tail=50 indexer
```

Run only one indexer; Compose disables the embedded indexer in the API.
Neither the migration nor indexer container receives merchant signing or Privy
credentials. Stop the stack with `docker compose --env-file .env.docker down`
(the database volume is retained). Never add `--volumes` to stop a stack with
data you need. If reusing an existing PostgreSQL volume, use its existing
credentials; editing the env file will not reset an initialized password.

See [DEPLOYMENT.md](../DEPLOYMENT.md), [API_REFERENCE.md](./API_REFERENCE.md), [SECURITY.md](./SECURITY.md), and [OPERATIONS.md](./OPERATIONS.md).

## Merchant reservation safety

Migration `0002_atomic_merchant_jobs` adds a partial unique index for
PENDING and SUBMITTED merchant jobs. Apply Alembic migrations to the intended
development or testnet database before using the updated merchant service.
Back up existing data first. If multiple unresolved jobs already exist for a
mandate, migration stops rather than deleting or changing their status.

The rate limiter now reserves hits atomically in SQLite and PostgreSQL.
An unresolved merchant job does not expire by age. An uncertain submission,
confirmation timeout or missing event retains its reservation; a receipt with
an explicit reverted status releases it. This intentionally favors preventing
unsafe retries over availability. Operators must reconcile orphaned jobs
against onchain transaction and mandate state before releasing reservations.
Never blindly delete or mark uncertain jobs as failed.

## Shared signing account and crash recovery

Migration `0003_merchant_signer_safety` adds a reservation per signing
address as well as the existing per-mandate reservation. Stop all API and
signing workers, back up the intended testnet database, and reconcile all
legacy PENDING/SUBMITTED jobs before upgrading. The migration refuses to
proceed while unresolved legacy jobs exist.

Read-only preparation signs once; the service persists the hash and nonce
before broadcasting. Retries use identical signed bytes. SUBMITTED means
the transaction may have been sent, not that an RPC acknowledged it. A
known pre-broadcast application error releases the reservation. A missing
receipt or ambiguous broadcast retains it, across all mandates using that
signer. The configured signer must be dedicated to workers sharing this
database; other applications must not submit transactions for that account.

For a migrated development or testnet database, inspect unresolved jobs:

```powershell
cd backend
.\.venv\Scripts\python.exe -m app.workers.merchant_reconcile
```

This command only reads database rows and RPC receipts. It neither changes
job state nor sends transactions. A missing receipt is not proof of failure;
a successful receipt still requires event, canonical-chain and metadata
reconciliation before any reservation may be released. See
[OPERATIONS.md](./OPERATIONS.md).

Raw signed transactions are intentionally not persisted in this step.
A crash just before broadcast can require manual reconciliation. Automated merchant
recovery, production finality/reorg compensation, fully transactional receipt/idempotency
finalization and real PostgreSQL concurrency verification remain outstanding.
Do not use with real funds.


## Database read performance

Apply migrations through `0004_receipt_history_index` before measuring
receipt-history performance. See the [database read performance guide](OPERATIONS.md#database-read-performance)
for migration precautions, query-count regression tests and a PostgreSQL
query-plan measurement method. SQLite results are local checks, not
production PostgreSQL latency estimates.

## Blockchain indexer integrity

Each contract batch commits events, projections and the checkpoint together.
Checkpoint divergence is detected without destructive automatic rollback.
See the [indexer recovery runbook](OPERATIONS.md#checkpoint-mismatch-or-incomplete-legacy-history)
for the dry-run, testnet-only scoped reset and backfill procedure. Existing
projections may be stale during recovery; confirmations are not finality.

## Read API performance benchmark

From the backend directory, run:

```bash
python -m benchmarks.read_api --rows 2000 --requests 300 --concurrency 1 8 16 --output benchmark-results.json
```

The benchmark uses an isolated synthetic SQLite dataset and exercises six
real read routes with bounded concurrent requests. No real credentials,
network server, external RPC or configured database are used. See the
[benchmark runbook](OPERATIONS.md#backend-read-api-benchmarking) for metrics,
CI artifacts, and measurement limitations.
