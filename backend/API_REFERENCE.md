# SplitVault Backend — API Reference

Base URL: `/api/v1` · Errors: `{ "error": string, "code": string }` · `uint256` values: base-10 strings.

Application HTTP responses include a server-generated `X-Request-ID` header for
support and log correlation. Unhandled errors before response start return a
generic JSON 500 with code `internal-error`. Allowed browser origins can read
the header; CORS preflight and external proxy-generated responses are excluded.
See [operations](OPERATIONS.md#request-correlation-and-structured-logs).

| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/livez` | Public | Process liveness; no DB or RPC |
| `GET` | `/api/v1/readyz` | Public | Bounded database query; 503 when unavailable |
| `GET` | `/api/v1/health` | Public | DB, RPC, and indexer cursor lag status |
| `POST` | `/api/v1/auth/session` | Privy JWT (`Bearer`) | Verifies JWT, resolves Privy wallets, upserts `users` + `wallets` |
| `GET` | `/api/v1/pools` | Optional Privy JWT | Paginated `GroupPoolEscrow` pools + `myContribution` |
| `GET` | `/api/v1/transfers` | Privy JWT (`Bearer`) | Paginated `ReversibleTransfer` records for verified user wallets |
| `GET` | `/api/v1/mandates` | Privy JWT (`Bearer`) | Paginated `RecurringAllowance` mandates for verified user wallets |
| `GET` | `/api/v1/receipts` | Privy JWT (`Bearer`) | Persisted cross-device receipts |
| `POST` | `/api/v1/receipts` | Privy JWT (`Bearer`) | Verifies `tx_hash` on Base Sepolia and persists deduplicated receipt |
| `POST` | `/api/v1/merchant/charge` | Privy JWT **or** `X-Internal-Service-Key` | Executes `RecurringAllowance.executeCharge` with `Idempotency-Key` & rate limits |
