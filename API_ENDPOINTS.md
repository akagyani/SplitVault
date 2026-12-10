# SplitVault — FastAPI Endpoint Reference

**Base Path:** `/api/v1`  
**Framework:** FastAPI (Python 3.12+, Pydantic v2)  
**Error Format:** `{ "error": string, "code": string }` with `Cache-Control: no-store`.  
**BigInt Convention:** All `uint256` amounts and on-chain IDs are serialized as base-10 strings (`^\d+$`).

---

## 1. Health & Observability

### `GET /api/v1/health`
- **Auth:** Public.
- **Response (`200 OK`):**
  ```json
  {
    "ok": true,
    "chainId": 84532,
    "db": "ok",
    "rpc": "ok",
    "indexer": { "headBlock": 21450120, "minCursorBlock": 21450118, "lagBlocks": 2 }
  }
  ```
- **Errors:** `503` (`db-unavailable` | `rpc-unavailable`).

---

## 2. Authentication & Session

### `POST /api/v1/auth/session`
Validates the caller's Privy JWT, fetches verified wallet accounts from Privy's server API, upserts `users` + `wallets` in Supabase PostgreSQL, and returns the server-verified wallet identity.
- **Auth:** `Authorization: Bearer <privy_access_token>` (Required).
- **Request Body:** None (wallet is derived from Privy's verified user record, never trusted from client body). Optional `{ "preferredWalletType": "smart_wallet" | "embedded_eoa" }`.
- **Response (`200 OK`):**
  ```json
  {
    "userId": "550e8400-e29b-41d4-a716-446655440000",
    "privyDid": "did:privy:cm123456",
    "primaryWallet": "0xabc123...def456",
    "wallets": [
      { "address": "0xabc123...def456", "walletType": "smart_wallet" }
    ]
  }
  ```
- **Errors:** `401 unauthorized`, `403 no-verified-wallet`, `502 privy-upstream-error`.

---

## 3. Indexed Domain Reads

### `GET /api/v1/pools`
Returns indexed `GroupPoolEscrow` pools (newest first).
- **Auth:** Optional (`Authorization: Bearer <privy_token>`). When authenticated, `myContribution` is computed for the verified wallet.
- **Query Parameters:**
  - `limit`: `int` (default `50`, `1..100`)
  - `cursor`: `str` (optional `poolId` for keyset pagination)
  - `status`: `"open" | "funded" | "cancelled" | "expired"` (optional)
- **Response (`200 OK`):**
  ```json
  {
    "pools": [
      {
        "id": "12",
        "creator": "0x...",
        "vendor": "0x...",
        "title": "Team Dinner",
        "targetAmount": "120000000",
        "totalDeposited": "80000000",
        "deadline": "1765411200",
        "expectedParticipants": "4",
        "participantCount": "3",
        "settled": false,
        "cancelled": false,
        "myContribution": "30000000",
        "txHashes": { "created": "0x...", "settled": null, "cancelled": null }
      }
    ],
    "nextCursor": "11"
  }
  ```
- **Errors:** `400 bad-request`, `401 unauthorized` (only if malformed Bearer token is sent).

### `GET /api/v1/pools/{pool_id}`
- **Auth:** Optional.
- **Response (`200 OK`):** Single pool object + `contributions` summary.
- **Errors:** `404 PoolNotFound`.

---

### `GET /api/v1/transfers`
Returns indexed `ReversibleTransfer` records where the verified user wallet is `sender` or `recipient`.
- **Auth:** Required (`Authorization: Bearer <privy_token>`).
- **Query Parameters:** `limit` (`1..100`, default `50`), `cursor`, `role` (`"all" | "sender" | "recipient"`), `status` (`0 | 1 | 2`).
- **Response (`200 OK`):**
  ```json
  {
    "transfers": [
      {
        "id": "45",
        "sender": "0x...",
        "recipient": "0x...",
        "amount": "25000000",
        "note": "Rent split",
        "createdAt": "1765400000",
        "unlockTime": "1765400600",
        "status": 0,
        "txHashes": { "initiated": "0x...", "resolved": null }
      }
    ],
    "nextCursor": null
  }
  ```
- **Errors:** `401 unauthorized`, `400 bad-request`.

---

### `GET /api/v1/mandates`
Returns indexed `RecurringAllowance` mandates where the verified user wallet is `payer` or `payee`.
- **Auth:** Required (`Authorization: Bearer <privy_token>`).
- **Query Parameters:** `limit` (`1..100`, default `50`), `cursor`, `active` (`bool`).
- **Response (`200 OK`):**
  ```json
  {
    "mandates": [
      {
        "id": "7",
        "payer": "0x...",
        "payee": "0x...",
        "label": "FitClub Gym",
        "maxAmountPerPeriod": "15000000",
        "periodSeconds": "2592000",
        "lastChargedAt": "1765000000",
        "totalCharged": "15000000",
        "active": true,
        "txHashes": { "created": "0x...", "revoked": null }
      }
    ],
    "nextCursor": null
  }
  ```
- **Errors:** `401 unauthorized`, `400 bad-request`.

---

## 4. Transaction Receipts

### `GET /api/v1/receipts`
- **Auth:** Required (`Authorization: Bearer <privy_token>`).
- **Query Parameters:** `limit` (`1..100`, default `100`).
- **Response (`200 OK`):** `{ "receipts": ReceiptDto[] }`.

### `POST /api/v1/receipts`
Persists a user receipt after verifying `hash` on Base Sepolia (or `indexed_events`).
- **Auth:** Required (`Authorization: Bearer <privy_token>`).
- **Headers:** Optional `Idempotency-Key`.
- **Request Body:**
  ```json
  {
    "kind": "pool",
    "refId": "12",
    "event": "contributed",
    "title": "Team Dinner",
    "summary": "You contributed $30.00.",
    "amount": "30000000",
    "direction": "out",
    "statusLabel": "Paid",
    "tone": "success",
    "at": 1765400100,
    "atLabel": "Your payment",
    "hash": "0x...",
    "details": [{ "label": "Pool", "value": "Group pool #12" }]
  }
  ```
- **Response (`201 Created`):** `{ "id": "uuid", "deduplicated": false }`.
- **Errors:** `400 bad-request`, `401 unauthorized`, `422 invalid-tx-hash`.

---

## 5. Merchant Payment Execution

### `POST /api/v1/merchant/charge`
Executes `RecurringAllowance.executeCharge(mandateId, amount)` using the server-side `DEMO_MERCHANT_PRIVATE_KEY`.
- **Auth:** Either:
  1. `Authorization: Bearer <privy_token>` (enforces `verifiedWallet == mandate.payer`), **OR**
  2. `X-Internal-Service-Key: <shared_secret>` from the Next.js `/api/demo-merchant/charge` thin adapter (preserving frozen client compatibility).
- **Headers:** Optional `Idempotency-Key: <uuid>` (prevents duplicate charges/replays).
- **Request Body:**
  ```json
  {
    "mandateId": "7",
    "amount": "15000000"
  }
  ```
  (`amount` optional; defaults to `mandate.maxAmountPerPeriod` read from chain).
- **Response (`200 OK`):** `{ "hash": "0x..." }`.
- **Errors:**
  - `400`: `bad-request`, `not-demo-merchant`, or Solidity revert (`PeriodNotElapsed`, `MandateNotActive`, `AmountExceedsMax`, `ERC20InsufficientAllowance`, `ERC20InsufficientBalance`)
  - `401`: `unauthorized`
  - `403`: `forbidden`
  - `409`: `idempotency-conflict`
  - `429`: `rate-limited`
  - `502`: `not-confirmed`
  - `503`: `merchant-not-configured` | `merchant-out-of-gas`

### Compatibility Mapping: Next.js Thin Adapter (`POST /api/demo-merchant/charge`)
The existing Next.js route (`SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts`) can be reduced to a ~25-line proxy that forwards `{ mandateId, amount }` + `X-Internal-Service-Key` + `X-Forwarded-For` to `FASTAPI_INTERNAL_URL/api/v1/merchant/charge` and returns the exact status and JSON body (`{ hash }` or `{ error, code }`). **Zero client-side changes are required.**
