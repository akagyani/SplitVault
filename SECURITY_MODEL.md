# SplitVault — Security Architecture & Threat Model

**Scope:** FastAPI Backend · Supabase PostgreSQL · Base Sepolia Workers · Next.js Adapter

---

## 1. Authentication & JWT Validation (`auth_service.py`)

- **Token Source:** Privy Access Token (`Authorization: Bearer <jwt>`).
- **Cryptographic Verification:**
  - Fetch and cache Privy's ES256 JWKS (`https://auth.privy.io/api/v1/apps/{PRIVY_APP_ID}/jwks.json`, TTL 1h with key-rotation fallback).
  - Verify via `PyJWT` (`algorithms=["ES256"]`):
    - `iss == "privy.io"`
    - `aud == PRIVY_APP_ID`
    - `exp` (with <= 30s clock skew) and `iat`
    - `sub` present (`did:privy:...`).
- **Wallet Ownership Authorization:**
  - **Never trust a wallet address from request body, query params, or headers.**
  - On `POST /api/v1/auth/session` (and on cache miss), query Privy's server API (`GET https://auth.privy.io/api/v1/users/{did}` using Basic Auth `PRIVY_APP_ID:PRIVY_APP_SECRET`) to obtain the user's verified `smart_wallet` / `embedded_eoa` addresses.
  - Persist the verified `(user_id, address)` mapping in `wallets`. All user-scoped endpoints (`GET /transfers`, `GET /mandates`, `GET/POST /receipts`) filter strictly by `ctx.verified_wallets`.

---

## 2. Authorization by Resource

| Endpoint / Action | Authorization Rule |
| :--- | :--- |
| `GET /api/v1/pools` | Public catalog; `myContribution` only returned for `ctx.verified_wallets`. |
| `GET /api/v1/transfers` | Returns rows where `sender_address IN ctx.verified_wallets` OR `recipient_address IN ctx.verified_wallets`. |
| `GET /api/v1/mandates` | Returns rows where `payer_address IN ctx.verified_wallets` OR `payee_address IN ctx.verified_wallets`. |
| `GET / POST /api/v1/receipts` | Scoped strictly to `wallet_address IN ctx.verified_wallets`. |
| `POST /api/v1/merchant/charge` | Requires either `ctx.verified_wallets` owning `mandate.payer` on-chain, OR `X-Internal-Service-Key` from the Next.js adapter; **always** verifies `mandate.payee == DEMO_MERCHANT_ADDRESS` on-chain. |

---

## 3. Protection Against Replayed Merchant Requests & Idempotency

1. **On-Chain Replay Protection:** `RecurringAllowance.sol` enforces `block.timestamp >= lastChargedAt + periodSeconds`, making double-charges within the same billing period impossible on-chain.
2. **Off-Chain Request Idempotency (`idempotency_keys` table):**
   - `POST /api/v1/merchant/charge` and `POST /api/v1/receipts` support `Idempotency-Key` (UUID/string <= 128 chars).
   - Stored as `(scope, key, request_hash, response_status, response_body, expires_at)`.
   - Same key + same `request_hash` returns the cached response without re-submitting a transaction; same key + different `request_hash` returns `409 idempotency-conflict`.
3. **In-Flight Locking:** Before submitting `executeCharge`, `merchant_charge_jobs` checks for an active `pending`/`submitted` job for the same `mandate_id` within the last 30 seconds to prevent concurrent double-submission races.

---

## 4. Rate Limiting & Input Validation

- **Database-Backed Rate Limiting (`rate_limits` table):**
  - Replaces the in-memory `Map` in `app/api/demo-merchant/charge/route.ts`.
  - Atomic PostgreSQL `INSERT ... ON CONFLICT DO UPDATE` sliding/fixed window counter:
    - `merchant:charge`: `12 requests / 60s` per `user_id` (or `client_ip` when via adapter).
    - `auth:session`: `20 requests / 60s` per `user_id`.
    - `reads`: `120 requests / 60s` per IP/user.
- **Input Validation (Pydantic v2):**
  - Strict regexes: EVM addresses `^0x[0-9a-fA-F]{40}$`, tx hashes `^0x[0-9a-fA-F]{64}$`, `uint256` strings `^\d{1,30}$`.
  - Reject negative or zero amounts at the API boundary before touching RPC.

---

## 5. RPC Failure Handling & Transaction Verification

- **RPC Resilience (`provider_service.py`):**
  - Primary + secondary Base Sepolia RPC endpoints.
  - Timeout `10s` per call; up to 3 retries with jittered exponential backoff on HTTP `429` / `502` / `503` / timeout.
  - Startup assertion: `await w3.eth.chain_id == 84532` (prevents accidental mainnet signing).
- **Transaction Verification:**
  - `POST /api/v1/receipts`: If `hash` is supplied, the backend fetches `eth_getTransactionReceipt(hash)`, asserts `status == 1`, and confirms at least one log was emitted by a known SplitVault contract (`DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, `RecurringAllowance`) involving the user's verified wallet.
  - `POST /api/v1/merchant/charge`: Runs `eth_call` (`simulateContract`) before signing, then parses `MandateCharged` from the mined receipt.

---

## 6. Secret Management & Safe Logging

- **Secrets:**
  - `DATABASE_URL`, `PRIVY_APP_SECRET`, `DEMO_MERCHANT_PRIVATE_KEY`, `KEEPER_PRIVATE_KEY`, `INTERNAL_SERVICE_KEY`, `CRON_SECRET` are injected via environment variables (Docker secrets / cloud secret manager) — never committed to Git and never prefixed with `NEXT_PUBLIC_`.
- **Logging Redaction:**
  - Structured JSON logging (`structlog` / Python `logging`) with a mandatory filter redacting `Authorization`, `X-Internal-Service-Key`, `PRIVY_APP_SECRET`, and any `0x[0-9a-fA-F]{64}` private key patterns.
  - Never log raw JWTs, private keys, or full `DATABASE_URL` credentials.

---

## 7. Supabase PostgreSQL Row Level Security (RLS)

- **RLS Enabled on All Tables:** Even though FastAPI connects with a privileged backend role (`service_role` / dedicated `splitvault_api` role), enabling RLS on all tables in Supabase **blocks accidental exposure via Supabase PostgREST / anon keys**:
  - `ALTER TABLE <table_name> ENABLE ROW LEVEL SECURITY;` on every table.
  - No `anon` or `authenticated` Supabase policies are granted for write operations; if PostgREST is ever enabled for user reads, policies restrict `SELECT` to `auth.jwt() ->> 'sub' = privy_did` via `users` join.
  - FastAPI uses a dedicated backend connection pool over TLS (`sslmode=require`), never exposing database credentials to the browser.
