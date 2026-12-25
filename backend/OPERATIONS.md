# SplitVault Backend — Operations

## Deployment health and diagnostics

| Endpoint | Purpose | Expected response |
| --- | --- | --- |
| `GET /api/v1/livez` | API process responds | 200, no external dependencies |
| `GET /api/v1/readyz` | Database connection/query works | 200 or 503; query bounded to 3 seconds |
| `GET /api/v1/health` | Existing DB, RPC and indexer-lag diagnostics | 503 on DB error; RPC error is reported in the body |

Use liveness and readiness for orchestrator probes. Readiness alone does not
establish that all migrations, RPC calls, or payment flows work; the Compose
startup requires a successful migration and CI checks the migrated table.
Monitor RPC status, indexer tick failures, and cursor lag separately. A running
indexer process is not proof that it is progressing; the old import-only
container health check has been removed. No automatic payment retries or
worker failover are introduced.

For the local stack, run from `backend/`:

```bash
docker compose --env-file .env.docker ps --all
docker compose --env-file .env.docker logs --tail=50 api indexer
```

If migration fails, inspect its logs before retrying. Do not delete the database
volume or bypass the migration gate. Before upgrades to the schema, stop the
API/indexer, back up the intended database and follow the reservation safety
instructions below. Keep logs private; they may include identifiers and RPC
errors. Never share complete rendered Compose configuration or environment
dumps as they can contain credentials.

## Indexer Worker (`app/workers/indexer.py`)
- Monitors `DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, and `RecurringAllowance`.
- Uses `INDEXER_CONFIRMATIONS=2` behind chain head and verifies `cursor.last_block_hash` every tick.
- Automatically rolls back `INDEXER_REORG_LOOKBACK=12` blocks on reorg and replays idempotently via `uq_indexed_event`.
- Backfill from deployment block by setting `INDEXER_START_BLOCK` before first run.

## Merchant Charge Lifecycle (`app/services/merchant/merchant_service.py`)

- PENDING reserves the mandate and signing wallet. A known preparation failure
  can become FAILED without sending a transaction.
- SUBMITTED records the locally derived transaction hash and nonce **before**
  broadcast. A missing acknowledgment does not prove that broadcast failed.
- CONFIRMED requires a successful receipt with a matching MandateCharged event
  and persisted receipt/idempotency metadata.
- A reverted receipt may release the reservation; uncertain results keep it.
- Use a dedicated testnet signing account and one shared database for all
  signing workers. Never use this account from an external script in parallel.
- Before migrations or rollbacks, stop API/signing workers and reconcile
  unresolved jobs. Back up the database first.

### Read-only reconciliation

Run `python -m app.workers.merchant_reconcile` from the backend directory
with the intended migrated testnet database configured. Inspect the reported
job ID, mandate, signer, hash, nonce and receipt observation. Check the
canonical chain, contract event and receipt/idempotency metadata against the
intended payment. An RPC outage or invisible receipt is not proof that a
transaction did not execute. Do not delete a reservation, automatically
re-sign a payment, or mark a job failed just because it is old or lacks a hash.
The tool intentionally does not perform state transitions or automatic sends.
