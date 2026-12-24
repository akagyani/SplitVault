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

### Option 2 (Optional) — Linux / WSL2 / Docker (Full PostgreSQL + On-Chain Signer + Indexer)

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

# Optional Docker Compose (PostgreSQL + migrations + API + indexer):
# cd backend && cp .env.example .env && docker compose up --build
```

See [DEPLOYMENT.md](./DEPLOYMENT.md), [API_REFERENCE.md](./API_REFERENCE.md), [SECURITY.md](./SECURITY.md), and [OPERATIONS.md](./OPERATIONS.md).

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
A crash just before broadcast can require manual reconciliation. Automated
recovery, finality/reorg handling, fully transactional receipt/idempotency
finalization and real PostgreSQL concurrency verification remain outstanding.
Do not use with real funds.
