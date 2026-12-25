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

## Request correlation and structured logs

The API emits one JSON `http_request_completed` record per HTTP request
handled by the application. Each such request receives a new server-generated
UUID in the `X-Request-ID` response header. An incoming client-supplied ID is
not trusted or echoed. Logs from services invoked by the request inherit the
same ID through task-local context; concurrent requests remain separate.

Fields include `request_id`, `method`, `route`, `route_name`, `status_code`,
`duration_ms`, `outcome`, `level`, and UTC `timestamp`. The route is the
framework's matched template (which may omit an included router prefix),
not the raw client path; unmatched routes use a fixed marker. The
`route_name` also identifies the matched handler. Example (illustrative):

```json
{"event":"http_request_completed","module":"app.core.request_logging","request_id":"e420a793-2a4c-4944-8a8f-28d36f2b3897","method":"GET","route":"/livez","route_name":"liveness","status_code":200,"duration_ms":0.48,"outcome":"completed","level":"info","timestamp":"2026-12-25T12:00:00Z"}
```

Inspect a request and the matching logs from `backend/`:

```powershell
$response = Invoke-WebRequest -Uri http://127.0.0.1:8000/api/v1/livez -UseBasicParsing
$requestId = $response.Headers["X-Request-ID"]
docker compose --env-file .env.docker logs --no-color api | Select-String -SimpleMatch $requestId
```

Use `LOG_LEVEL=INFO` for normal operations (in `.env.docker` or the host
environment). 4xx responses produce warning-level completion logs; 5xx and
unexpected application failures produce error-level logs. Duration includes
application response processing. A cancelled or partially sent request is
not treated as a clean success. Unexpected errors before the response starts
return a generic 500 JSON response with a request ID and no raw exception
details. An already-started response cannot safely be replaced.

Allowed browser origins can read the response ID via CORS. CORS preflight
requests are handled outside this logging middleware; a reverse proxy may
also generate responses that never enter the app. The ID is scoped to this
backend request, not propagated across every service or through the frontend
adapter.

The worker logs successful tick duration, per-contract event counts, and
failure duration/type, consecutive failures and retry delay. Request logs
do not read headers, request/response bodies, raw paths, query strings, or
client addresses. The application avoids logging raw Privy/RPC exception
messages and payment amounts; known job/mandate identifiers remain useful
for operational reconciliation. The Structlog processor additionally redacts
recognized credential fields and patterns. This is not a guarantee that
arbitrary third-party logs, proxy access logs, or streaming-error tracebacks
are secret-free. Logs can still contain operational identifiers. Restrict
access/retention and never publish full logs or environment files.

The application config replaces Uvicorn's raw access log and suppresses
routine HTTP/RPC/SQL client debug output. External log collection, metrics
aggregation, alerting, retention policy and distributed tracing are not yet
configured. For a deployed testnet instance, begin with alerts on sustained
5xx responses, slow requests, readiness failure, repeated indexer failures
and growing cursor lag; investigate before retrying any uncertain payment.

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
