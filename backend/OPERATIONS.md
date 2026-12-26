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
backend request, not propagated across every service. The Next.js merchant
adapter forwards a valid backend-generated request ID and bounded retry delay.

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

## API admission control and request limits

The API uses a bounded, process-local fixed-window limiter before route
authentication, database access, or RPC calls. Failed authentication and
unmatched paths consume admission budget. The existing database-backed limit
of 12 merchant charge attempts per authenticated user per minute remains
independent.

| Environment variable | Default | Meaning |
| --- | ---: | --- |
| `API_RATE_PEER_PER_MINUTE` | 120 | All admitted HTTP requests per peer |
| `API_RATE_SENSITIVE_PER_MINUTE` | 30 | Non-read methods and health diagnostics per peer |
| `API_RATE_GLOBAL_PER_MINUTE` | 2400 | Total admitted requests per API process |
| `API_RATE_MAX_PEERS` | 4096 | Maximum tracked peers per window |
| `API_MAX_BODY_BYTES` | 65536 | Maximum request body bytes |
| `API_BODY_TIMEOUT_SECONDS` | 10 | Total request body read time in seconds |

Exceeding admission limits returns 429 with `Retry-After` (seconds). A full
peer table denies new peers until the next window rather than evicting
active counters. Invalid declared lengths return 400; oversized bodies,
including streamed bodies, return 413; stalled uploads return 408. Exact GET
liveness and readiness probes bypass rate admission but not body limits.
CORS preflight is handled outside the guard. The Next.js merchant adapter
additionally bounds its incoming body to 16 KiB and 10 seconds, and does not
automatically retry charges. A 429 does not mean a previously submitted
payment failed: check the existing job/receipt before retrying.

Peer identity is the ASGI client address (IPv4 or IPv6 /64); the guard does
not parse forwarding headers. Only configure server-side forwarded-header
trust for explicitly trusted reverse proxies. Do not trust arbitrary
internet-supplied forwarding headers. NAT clients or users behind the Next.js
adapter can share one peer budget. Treat these limits as testnet defaults and
measure normal legitimate traffic before adjusting them.

This is not distributed throttling or DDoS protection. Fixed windows allow
bursts at boundaries; budgets are independent across worker processes and
reset on restart. Deploy public services behind a trusted gateway with
shared rate limits, connection/concurrency limits and request size/time
limits. Restrict diagnostic/probe access at the network layer. Monitor 429
rates and readiness alongside legitimate traffic and avoid logging sensitive
request content.

## Database read performance

Wallet synchronization loads a single user's existing wallets with one joined
query and looks up missing verified addresses in batches of at most 500.
It preserves the original ownership reassignment rules and primary-wallet
ordering; it does not change authentication, JWT verification, or wallet
ownership resolution. Pool history retrieves only contribution pool IDs and
amounts for the requested page and verified wallets. The application sums
integer token base units before converting the result to Decimal; PostgreSQL
NUMERIC retains exact integer values. SQLite is for local development/tests
and is not an exact uint256 storage engine.

Receipt history orders by `at_unix DESC, created_at DESC, id DESC` to break
timestamp ties deterministically. Migration `0004_receipt_history_index`
replaces the narrower receipt index with
`idx_receipts_wallet_order (wallet_address, at_unix, created_at, id)`.
A single-wallet lookup can read its index range backwards rather than
sorting tied timestamps. Multiple-wallet lookups may still require a sort;
no index or latency improvement is assumed for every query. The larger
index adds storage and write-maintenance cost.

**Migration:** follow the existing database backup, migration and
reservation-safety guidance. Stop API/indexer writers before running
`alembic upgrade head` against the intended development/testnet database.
This migration uses ordinary index DDL (not concurrent index builds) and may
block queries or writes; use a maintenance window for a large receipts
table. The downgrade to revision `0003_merchant_signer_safety` restores the
original receipt index without deleting rows. Do not downgrade through the
signer-safety migration without reconciling unresolved payments.

### Measuring database reads

From `backend/`, run the reproducible local regression checks:

```bash
python -m pytest -q tests/test_database_efficiency.py
```

The tests count SQL SELECT statements on isolated SQLite data, check wallet
reassignment and receipt ordering, verify exact Decimal-row aggregation, and
exercise migration upgrade/downgrade on a seeded database. A local comparison
against the previous implementation measured:

| Wallets | First synchronization: before / after | Repeat synchronization: before / after |
| ---: | ---: | ---: |
| 1 | 4 / 3 | 4 / 2 |
| 12 | 15 / 3 | 4 / 2 |
| 505 | 508 / 4 | 4 / 2 |

These are SELECT statement counts, not total writes, query latency, throughput
or production PostgreSQL measurements. On the test database with 500 receipt
rows, SQLite used a temporary sort before the migration; afterward it used
the wallet-order index without a temporary sort for the single-wallet query.

For a representative **non-production PostgreSQL** dataset, run
`EXPLAIN (ANALYZE, BUFFERS)` for the receipt history query before and after
migration (substitute a wallet present in test data):

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM tx_receipts
WHERE wallet_address = '0x0000000000000000000000000000000000000001'
ORDER BY at_unix DESC, created_at DESC, id DESC
LIMIT 100;
```

Repeat for multiple wallets and realistic receipt distributions; record the
chosen plan, rows, buffer reads, elapsed time, and index size/write cost.
Use the same fixture and measurement conditions; do not treat a small
SQLite fixture as a PostgreSQL performance estimate. Never log actual
customer wallet ownership, credentials or query parameters to public logs.

## Indexer Worker (`app/workers/indexer.py`)

- Monitors `DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, and `RecurringAllowance`.
- Each contract batch commits event markers, derived state and its checkpoint
  in one database transaction. Errors (including decoding or missing creation
  events) roll back the batch; the worker retries with backoff.
- Events are ordered by block and log index; exact duplicate RPC logs are
  collapsed. Conflicting logs or changing block hashes prevent advancement.
- PostgreSQL uses a transaction-scoped advisory lock across indexer/reset
  processes. Use one worker with SQLite. RPC activity inside transactions
  can lengthen lock duration; measure batch sizes and latency on testnet.
- `INDEXER_CONFIRMATIONS=2` delays indexing behind the head; confirmations are
  not a finality guarantee. The worker checks the stored checkpoint hash and
  the batch block hashes, but cannot prove RPC log completeness.
- Backfill from a verified block at or before deployment using
  `INDEXER_START_BLOCK` before first run.

### Checkpoint mismatch or incomplete legacy history

A detected reorg or legacy ledger entry beyond the checkpoint now stops
advancement instead of automatically deleting events. The old
`INDEXER_REORG_LOOKBACK` setting is accepted for compatibility but unused.
Existing derived rows can be stale until recovered; API readiness is not
proof of index consistency. Inspect `indexer_reorg_detected`,
`indexer_uncheckpointed_events`, and `indexer_tick_failed` logs. Check the
canonical chain with a trusted RPC before taking action. A reorg during a
batch is retried without committing that batch.

The reset tool plans a scoped backfill, not a production reorg solution.
For legacy databases, even a matching checkpoint does not prove the old
non-atomic projector saved every row; verify projections or rebuild them
from known-good deployment history before relying on the data.

1. Stop API, merchant signing and all indexer processes. Keep the API offline
   during recovery. Back up the intended database; test recovery on a copy.
2. Verify the chain ID, selected contract address, and deployment/start block.
   Ensure configuration points to the intended **non-production Base Sepolia**
   database, with a start block at or before the first relevant event.
3. Run the dry-run command from `backend/` using the configured environment.
   Review the exact contract scope, row counts and unresolved merchant jobs.

   ```bash
   python -m app.workers.indexer_rebuild --contract GroupPoolEscrow
   ```

4. Reconcile all unresolved PENDING/SUBMITTED merchant jobs first. When
   satisfied with the backup and plan, substitute the verified address and
   start block into the following command (do not use the placeholder text):

   ```bash
   python -m app.workers.indexer_rebuild --contract GroupPoolEscrow --apply --expected-address VERIFIED_ADDRESS --expected-start-block VERIFIED_BLOCK
   ```

   This clears only the selected contract's derived tables, event ledger and
   cursor in one transaction. It preserves users, wallets, receipts,
   idempotency and merchant jobs. It refuses production settings, other
   chains, mismatched requested scope and unresolved jobs. Verify the target
   database independently: an environment label is not a database identity.
5. Start the standalone indexer (API still stopped), check logs, all contract
   checkpoints and reconstructed state against canonical testnet history.
   For Compose use `docker compose --env-file .env.docker run --rm --no-deps indexer`
   with the module command for steps 3–4, then start only the indexer service
   for replay. Restore the API only after successful catch-up and
   reconciliation of any retained receipts/merchant jobs. Retained records
   are **not** automatically corrected for orphaned transactions.

The existing charge projection uses a unique transaction hash, so multiple
distinct charge logs in one transaction may require a schema change; the
indexer now fails rather than silently losing a conflicting charge.
Actual PostgreSQL contention, RPC consistency, production finality, and
automatic compensation of orphaned payment records require further testing
and design. Do not use this recovery process for real funds.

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

## Backend read API benchmarking

From `backend/` with the project dependencies installed:

```bash
python -m benchmarks.read_api --rows 2000 --requests 300 --concurrency 1 8 16 --output benchmark-results.json
```

On Windows, use the activated virtual environment or
`.\.venv\Scripts\python.exe -m benchmarks.read_api` with the same arguments.
Use a new output filename for every run; the benchmark refuses to overwrite
an existing report. The manual **Backend Read Benchmark** GitHub Actions
workflow runs the same workload and uploads its JSON report for 14 days.
The ordinary backend pytest suite runs a smaller benchmark that enforces
response correctness and deterministic query counts, not timing thresholds.

### What it measures

- A new temporary file-based SQLite database, created from ORM metadata,
  containing the given number of synthetic pools, contributions, transfers,
  mandates and receipts per domain table. Half of the private payment rows
  belong to the pre-seeded synthetic wallet. No real wallet data is used.
- Real FastAPI GET routes for liveness, database readiness, pools, transfers,
  mandates and receipts, with API guard and request correlation middleware.
  It substitutes a private fake Privy authentication service only inside the
  isolated ASGI app, retaining the real identity synchronization dependency.
- Bounded closed-loop concurrent requests, evenly distributed among routes.
  Each level warms all six routes first. The response validator checks
  expected IDs, wallet filtering, order, limit, pool contribution and
  pagination cursor; a wrong HTTP 200 still counts as failed.
- Successful responses' nearest-rank p50/p95/p99 request latency, successful
  requests per second (including failed attempts in elapsed time), per-route
  counts and status distributions (status 0 means a transport timeout/error).
  SQL counts measure cursor executions on the benchmark engine, excluding
  connection pre-ping/transaction boundaries and setup. Latency excludes
  queue time before dispatch and client-side correctness verification.
- The steady-state transfer, mandate and receipt paths now skip the redundant
  post-commit user reload: two SELECTs rather than three for the pre-seeded
  identity. Identity and wallet updates still commit before authorization
  proceeds; callers that require a fresh ORM result retain the original
  repository method.

The benchmark never binds a network port, uses a supplied database URL, sends
transactions, invokes live RPC/Privy, or writes to a configured database.
Admission budgets are raised only for the temporary app, and the indexer is
not started. This measures neither real authentication overhead nor
first-login contention, request admission under production settings, HTTP
network/TLS latency, real PostgreSQL concurrency, or worker/RPC throughput.
The benchmark uses the ORM schema; migration execution and PostgreSQL
readiness remain covered separately by the normal CI smoke tests.

### Compare results and set budgets

Run the same command on each revision with the same dependency versions,
machine, workload, configuration and page size. Repeat at least three times
and compare per-route medians and tail latency; record machine/CPU allocation,
memory, Git revision and dependency versions. The JSON report includes
runtime versions and workload parameters. Short runs are useful for smoke
testing, not reliable p99 estimates. A failed request makes the command exit
nonzero; p50/p95/p99 are calculated from successful responses only and are
null when none succeed. An optional `--max-p95-ms` gates each route against
an explicitly selected machine-specific budget, never a universal CI SLA.

For a later staging capacity exercise, use a freshly migrated, isolated
PostgreSQL test database and synthetic testnet data. Measure query plans,
connection-pool wait, CPU, memory, HTTP status counts, and p95/p99 under a
controlled load with representative identities. Keep normal security limits
enabled, stop on unexpected 429/5xx, and do not target production or live
payment/signing endpoints. Do not extrapolate SQLite timings into a
production capacity estimate.


## Authentication and signing safety

Authenticated read requests use a bounded 60-second per-process wallet cache
(maximum 2,048 entries). State-changing identity dependencies and merchant
charges must resolve current ownership with Privy; a failed fresh lookup
does not authorize using a stale cached wallet. Unknown JWT signing keys
can trigger at most one forced JWKS refresh per 30 seconds per service
instance. A recently rotated key may require a brief retry. Do not treat
these limits as a distributed gateway or real-time revocation mechanism.

Demo merchant charging, signing, and broadcasting reject configured chains
other than Base Sepolia (84532), including local Anvil with another chain ID.
Use chain ID 84532 and a disposable development account for local signing
tests. Reads still validate the configured RPC chain. A successful known
contract transaction hash does not establish ownership or prove the
user-entered receipt metadata; do not present saved display receipts as
independently verified payment records.
