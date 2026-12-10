# SplitVault — Backend API Specification

**Base URL:** `/api` (Next.js App Router Route Handlers)  
**Network:** Base Sepolia (`chainId: 84532`)  
**Serialization:** JSON. All `bigint` values (`uint256` amounts and IDs) are serialized as base-10 digit strings (`/^\d+$/`) so `JSON.parse` never loses precision.

---

## 1. Authentication & Error Conventions

### Authentication
- **Privy JWT:** Protected endpoints require `Authorization: Bearer <privy_access_token>`.
- The server verifies the token via `@privy-io/server-auth` (`PrivyClient.verifyAuthToken`), resolves `privy_did` → `users` + `wallets` in PostgreSQL, and binds `ctx.walletAddress` (the user's primary smart/embedded wallet).
- **Public Read Endpoints:** `GET /api/v1/health` and `GET /api/v1/pools` (optional auth; when authenticated, includes `myContribution` for the user's wallet).

### Standard Error Response
All errors return `{ "error": string, "code": string }` with `Cache-Control: no-store`, matching `VaultError` in `SplitVault/frontend/src/lib/errors.ts`:

| HTTP Status | `code` | Meaning |
| :--- | :--- | :--- |
| `400` | `bad-request` / `invalid-input` / `<SolidityError>` | Malformed payload or contract preflight revert (e.g., `PeriodNotElapsed`, `MandateNotActive`) |
| `401` | `unauthorized` | Missing or invalid Privy JWT |
| `403` | `forbidden` | Authenticated user does not own the referenced wallet/mandate |
| `404` | `not-found` | Resource not found |
| `429` | `rate-limited` | Persistent DB rate limit exceeded |
| `502` | `not-confirmed` | On-chain tx mined without expected event |
| `503` | `merchant-not-configured` / `merchant-out-of-gas` / `indexer-lag` | Server wallet or RPC unavailable |

---

## 2. Endpoints

### 2.1 `GET /api/v1/health`
- **Auth:** Public.
- **Request:** None.
- **Response (`200 OK`):**
```json
{
  "ok": true,
  "chainId": 84532,
  "indexer": {
    "headBlock": 21450120,
    "cursors": {
      "groupPool": 21450118,
      "reversibleTransfer": 21450118,
      "recurringAllowance": 21450118
    },
    "lagBlocks": 2
  }
}
```
- **Errors:** `503` if PostgreSQL or Base Sepolia RPC is unreachable.

---

### 2.2 `POST /api/v1/auth/session`
Upserts the authenticated Privy user and links their active smart/embedded wallet address in PostgreSQL.
- **Auth:** Required (Privy JWT).
- **Request Body:**
```json
{
  "walletAddress": "0x1234...abcd",
  "walletType": "smart_wallet"
}
```
  - `walletAddress`: `/^0x[0-9a-fA-F]{40}$/` (verified against Privy user's linked accounts).
  - `walletType`: `"smart_wallet" | "embedded_eoa" | "external"`.
- **Response (`200 OK`):**
```json
{
  "userId": "uuid",
  "privyDid": "did:privy:...",
  "walletAddress": "0x1234...abcd",
  "walletType": "smart_wallet"
}
```
- **Errors:** `400 bad-request`, `401 unauthorized`, `403 forbidden` (if `walletAddress` is not linked to the Privy DID).

---

### 2.3 `GET /api/v1/pools`
Returns indexed `GroupPoolEscrow` pools (newest first), eliminating N+1 RPC `getPool` + `contributions` calls.
- **Auth:** Optional (if authenticated or `?wallet=0x...` is provided, populates `myContribution`).
- **Query Params:** `limit` (default `50`, max `100`), `cursor` (last `poolId`), `status` (`open | funded | cancelled | expired`), `wallet` (optional `0x` address).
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
      "txHashes": {
        "created": "0x...",
        "settled": null,
        "cancelled": null
      }
    }
  ],
  "nextCursor": "11"
}
```
- **Errors:** `400 bad-request` (invalid `limit` or `wallet`), `500 internal`.

---

### 2.4 `GET /api/v1/transfers`
Returns indexed `ReversibleTransfer` records where the authenticated user's wallet is `sender` or `recipient` (no 200-record global scan limit).
- **Auth:** Required (Privy JWT).
- **Query Params:** `limit` (default `50`, max `100`), `cursor` (last `transferId`), `role` (`sender | recipient | all`, default `all`), `status` (`0 | 1 | 2`).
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
      "txHashes": {
        "initiated": "0x...",
        "resolved": null
      }
    }
  ],
  "nextCursor": null
}
```
- **Errors:** `401 unauthorized`, `400 bad-request`.

---

### 2.5 `GET /api/v1/mandates`
Returns indexed `RecurringAllowance` mandates where the authenticated user's wallet is `payer` or `payee`.
- **Auth:** Required (Privy JWT).
- **Query Params:** `limit` (default `50`, max `100`), `cursor` (last `mandateId`), `active` (`true | false`).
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
      "txHashes": {
        "created": "0x...",
        "revoked": null
      }
    }
  ],
  "nextCursor": null
}
```
- **Errors:** `401 unauthorized`, `400 bad-request`.

---

### 2.6 `GET /api/v1/receipts` & `POST /api/v1/receipts`
Cross-device persistence for `Receipt` records (`SplitVault/frontend/src/lib/receipts.ts`), replacing `localStorage`-only storage.

- **`GET /api/v1/receipts`**
  - **Auth:** Required (Privy JWT).
  - **Query Params:** `limit` (default `100`, max `100`).
  - **Response (`200 OK`):** `{ "receipts": ReceiptDto[] }`.
- **`POST /api/v1/receipts`**
  - **Auth:** Required (Privy JWT).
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
  - **Server Validation:** If `hash` is provided, verifies on Base Sepolia (or `indexed_events`) that `hash` is a confirmed transaction involving the user's wallet or target contract.
  - **Response (`201 Created`):** `{ "id": "uuid", "deduplicated": false }`.
  - **Errors:** `400 bad-request`, `401 unauthorized`, `422 invalid-tx-hash`.

---

### 2.7 `POST /api/demo-merchant/charge` (Hardening Existing Route)
Existing route at `SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts`. Keep exact request/response contract so frozen frontend `VaultClient.simulateMerchantCharge` works unchanged, while adding server-side hardening:

- **Auth:** Verify Privy JWT when present; verify `mandate.payer` matches the authenticated wallet (preventing third parties from draining merchant gas).
- **Rate Limiting:** Move from in-memory `Map` to PostgreSQL `rate_limits` table (`12 req / 60s` per `userId` + IP).
- **Request Body:** `{ "mandateId": string, "amount"?: string }` (digits `/^\d{1,30}$/`).
- **Response (`200 OK`):** `{ "hash": "0x..." }`.
- **Audit:** Record every attempt in `merchant_charge_jobs`.
- **Errors:** `400 bad-request | not-demo-merchant | <SolidityError>`, `401 unauthorized`, `403 forbidden`, `429 rate-limited`, `502 not-confirmed`, `503 merchant-not-configured | merchant-out-of-gas`.

---

### 2.8 `POST /api/v1/internal/keeper/tick` (Cron / Worker Trigger)
- **Auth:** Internal shared secret (`Authorization: Bearer <CRON_SECRET>`), never exposed to browsers.
- **Behavior:**
  1. Queries `transfers` where `status = 0 AND unlock_time_unix <= EXTRACT(EPOCH FROM now())` (batch of 10) and submits `ReversibleTransfer.finalizeTransfer(id)`.
  2. Queries `mandates` where `active = true AND payee_address = <managed_merchant> AND next_charge_at_unix <= EXTRACT(EPOCH FROM now())` and submits `executeCharge`.
- **Response (`200 OK`):** `{ "finalizedTransfers": number, "chargedMandates": number, "txHashes": string[] }`.
- **Errors:** `401 unauthorized`, `500 internal`.
