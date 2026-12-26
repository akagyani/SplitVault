# SplitVault Backend — API Reference

Base URL: `/api/v1` · Errors: `{ "error": string, "code": string }` · `uint256` values: base-10 strings.

Application HTTP responses include a server-generated `X-Request-ID` header for
support and log correlation. Unhandled errors before response start return a
generic JSON 500 with code `internal-error`. Allowed browser origins can read
the header; CORS preflight and external proxy-generated responses are excluded.
See [operations](OPERATIONS.md#request-correlation-and-structured-logs).

The API admission guard returns 429 (`rate-limited`) with `Retry-After` in
seconds when a request budget is exhausted. Invalid Content-Length returns
400, a body above the configured byte limit returns 413 (`payload-too-large`),
and a stalled body returns 408 (`request-timeout`). Default body limit:
64 KiB, 10 seconds. Receipt writes allow up to 32 detail entries, with label
and value limits of 128 and 1024 characters respectively; reference IDs are
limited to 64 characters, timestamps to a nonnegative signed 64-bit integer,
and decimal uint256 fields must fit the unsigned 256-bit range. The Next.js
merchant adapter has a separate 16 KiB body cap. Do not automatically retry
payment requests; follow the existing idempotency and reconciliation flow.
See [API admission limits](OPERATIONS.md#api-admission-control-and-request-limits).

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/livez` | Public | Process liveness; no DB or RPC |
| `GET` | `/api/v1/readyz` | Public | Bounded database query; 503 when unavailable |
| `GET` | `/api/v1/health` | Public | DB, RPC, and indexer cursor lag status |
| `POST` | `/api/v1/auth/session` | Privy JWT (`Bearer`) | Verifies JWT, resolves Privy wallets, upserts `users` + `wallets` |
| `GET` | `/api/v1/pools` | Optional Privy JWT | Paginated `GroupPoolEscrow` pools + `myContribution` |
| `GET` | `/api/v1/transfers` | Privy JWT (`Bearer`) | Paginated `ReversibleTransfer` records for verified user wallets |
| `GET` | `/api/v1/mandates` | Privy JWT (`Bearer`) | Paginated `RecurringAllowance` mandates for verified user wallets |
| `GET` | `/api/v1/receipts` | Privy JWT (`Bearer`) | Persisted cross-device receipts, newest first (timestamp, creation time, ID) |
| `POST` | `/api/v1/receipts` | Privy JWT (`Bearer`) | Verifies `tx_hash` on Base Sepolia and persists deduplicated receipt |
| `POST` | `/api/v1/merchant/charge` | Privy JWT **or** `X-Internal-Service-Key` | Executes `RecurringAllowance.executeCharge` with `Idempotency-Key` & rate limits |
