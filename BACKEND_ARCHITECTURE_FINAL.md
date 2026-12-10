# SplitVault — Finalized Backend Architecture

**Stack:** Python 3.12+ · FastAPI · Pydantic v2 · SQLAlchemy 2.x (Async) · Alembic · `web3.py` (`AsyncWeb3`) · Supabase PostgreSQL (`asyncpg`) · Docker  
**Network:** Base Sepolia (`chainId: 84532`)  
**Constraint:** Existing Next.js frontend UI, hooks, `viem` client, and `DemoEngine` remain **frozen**.

---

## 1. Architectural Principles & Authority Boundaries

1. **On-Chain Authority (Source of Truth):**
   - `DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, and `RecurringAllowance` on Base Sepolia are the **sole authority** for token balances, escrow funds, pool settlement, refund eligibility, transfer status, mandate status, spending limits, and billing periods.
   - PostgreSQL **never** overrides on-chain financial state. Every state-mutating business decision (e.g., `executeCharge`, `finalizeTransfer`, `verifyReceipt`) is either executed on-chain or verified against confirmed Base Sepolia receipts/logs.
2. **PostgreSQL as Indexed Read-Cache & Metadata Store:**
   - Stores indexed contract events, derived query projections (eliminating `VaultClient`'s 200-record RPC scan ceiling), cross-device `tx_receipts`, user-wallet links, idempotency keys, rate limits, and keeper job audit trails.
3. **Process Separation:**
   - **API Process (`uvicorn` / FastAPI):** Stateless HTTP/JSON API serving reads, auth verification, receipt persistence, and merchant charge orchestration.
   - **Indexer Worker Process (`python -m app.workers.indexer`):** Dedicated long-running process polling `eth_getLogs` with confirmation lag and reorg rollback.
   - **Keeper Worker Process (`python -m app.workers.keeper`):** Dedicated scheduled/loop worker submitting permissionless `finalizeTransfer` and due merchant `executeCharge` transactions.

---

## 2. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Frozen Next.js Frontend (Browser)"]
        UI["React UI + useSplitVault / useReceipts"]
        Viem["viem + Privy Smart Wallet"]
        Demo["DemoEngine (Local Simulation)"]
    end

    subgraph NextServer["Next.js Server (Existing Deployment)"]
        Adapter["POST /api/demo-merchant/charge (Thin Server-Side Adapter)"]
    end

    subgraph FastAPI["Containerized FastAPI Backend (Python 3.12+)"]
        API["FastAPI App (Pydantic v2 + Routers)"]
        Services["10 Independent Service Modules"]
        AuthSvc["Privy JWT + Wallet Ownership Verifier"]
    end

    subgraph Workers["Separate Worker Containers"]
        Indexer["Event Indexer Worker (AsyncWeb3)"]
        Keeper["Keeper / Relayer Worker (AsyncWeb3)"]
    end

    subgraph Data["Supabase PostgreSQL"]
        PG[("PostgreSQL 15+ (asyncpg + Alembic + RLS)")]
    end

    subgraph Chain["Base Sepolia (84532)"]
        RPC["Dedicated Base Sepolia RPC"]
        Contracts["DemoUSDC | GroupPoolEscrow | ReversibleTransfer | RecurringAllowance"]
    end

    UI --> Viem
    UI -.-> Demo
    Viem -- "UserOps / Signed Txs" --> Contracts
    UI -- "POST /api/demo-merchant/charge" --> Adapter
    Adapter -- "HTTPS + X-Service-Key" --> API
    UI -- "HTTPS + Privy JWT" --> API
    API --> AuthSvc
    API --> Services
    Services --> PG
    Services -- "Read / Simulate / Verify" --> RPC
    Indexer -- "eth_getLogs" --> RPC
    Indexer -- "Idempotent Upsert" --> PG
    Keeper -- "Poll Due Jobs" --> PG
    Keeper -- "finalizeTransfer / executeCharge" --> RPC
    RPC --> Contracts
```

---

## 3. Modular Service Architecture (10 Independent Modules)

Proposed package layout under `backend/app/`:

```text
backend/
├── alembic/                      # Alembic migrations & env.py (async)
├── app/
│   ├── core/                     # Settings (Pydantic BaseSettings), logging, errors
│   ├── db/                       # Async engine, session factory, Base
│   ├── repositories/             # 10. Database/Repository Layer
│   ├── services/
│   │   ├── auth_service.py       # 1. Authentication Service (Privy JWKS + API)
│   │   ├── provider_service.py   # 2. Blockchain Provider Service (AsyncWeb3 + retry)
│   │   ├── contract_service.py   # 3. Contract Interaction & Read Service (ABIs)
│   │   ├── indexer_service.py    # 4. Event Indexing Service (eth_getLogs + reorg)
│   │   ├── pool_service.py       # 5. Pool Service
│   │   ├── transfer_service.py   # 6. Transfer Service
│   │   ├── mandate_service.py    # 7. Mandate Service
│   │   ├── merchant_service.py   # 8. Merchant Payment Service
│   │   └── receipt_service.py    # 9. Transaction Receipt Service
│   ├── api/v1/                   # FastAPI routers & dependency injection
│   ├── schemas/                  # Pydantic v2 request/response models
│   └── workers/                  # indexer.py & keeper.py entrypoints
├── Dockerfile
└── docker-compose.yml
```

### Service Responsibilities & Boundaries

1. **Authentication Service (`auth_service.py`):**
   - Verifies Privy JWTs locally using Privy's ES256 JWKS (`PyJWT`), checking signature, `iss` (`privy.io`), `aud` (`PRIVY_APP_ID`), and `exp`.
   - Resolves `sub` (`did:privy:...`) and verifies wallet ownership against Privy's server API (`/api/v1/users/{did}`) before caching in `users` + `wallets`. Never trusts client-supplied addresses.
2. **Blockchain Provider Service (`provider_service.py`):**
   - Manages `AsyncWeb3` instances with primary + fallback Base Sepolia RPC URLs, exponential backoff on HTTP 429/5xx, request timeouts, and chain ID assertion (`84532`).
3. **Contract Interaction & Read Service (`contract_service.py`):**
   - Loads the exact exported ABIs (`DemoUSDC.abi.json`, `GroupPoolEscrow.abi.json`, `ReversibleTransfer.abi.json`, `RecurringAllowance.abi.json`).
   - Provides typed `eth_call` simulation (`simulate_contract`), `get_transaction_receipt`, and `parse_logs` helpers. Never holds user keys; only `merchant_service` / `keeper` access the dedicated relayer key.
4. **Event Indexing Service (`indexer_service.py`):**
   - Polls `eth_getLogs` in bounded block chunks (e.g., 2,000 blocks) behind a 2-block confirmation head.
   - Verifies `block_hash` continuity against `indexer_cursors`; rolls back & replays if a reorg is detected.
   - Dispatches decoded events to `PoolService`, `TransferService`, and `MandateService` handlers inside a single DB transaction.
5. **Pool Service (`pool_service.py`):**
   - Projects `PoolCreated`, `Contributed`, `PoolSettled`, `PoolCancelled`, `RefundClaimed` into `pools` and `pool_contributions`.
   - Serves paginated `list_pools` and `get_pool` queries without N+1 RPC calls.
6. **Transfer Service (`transfer_service.py`):**
   - Projects `TransferInitiated`, `TransferCancelled`, `TransferFinalized` into `transfers`.
   - Queries due pending transfers (`status = 0 AND unlock_time_unix <= now`) for the Keeper.
7. **Mandate Service (`mandate_service.py`):**
   - Projects `MandateCreated`, `MandateCharged`, `MandateRevoked` into `mandates` and `mandate_charges`.
   - Queries active mandates due for billing.
8. **Merchant Payment Service (`merchant_service.py`):**
   - Executes `RecurringAllowance.executeCharge` using the server-side `DEMO_MERCHANT_PRIVATE_KEY` after:
     - Verifying `mandate.payee == merchant_address` on-chain (authoritative check),
     - Enforcing idempotency (`Idempotency-Key`) and DB rate limits,
     - Running `eth_call` simulation first (zero gas wasted on reverts),
     - Confirming `MandateCharged` event in the mined receipt.
9. **Transaction Receipt Service (`receipt_service.py`):**
   - Persists cross-device `tx_receipts` after verifying the `tx_hash` on Base Sepolia (or against `indexed_events`).
10. **Database / Repository Layer (`repositories/`):**
    - Encapsulates all SQLAlchemy 2.x async queries (`select`, `insert().on_conflict_do_update`, `async_sessionmaker`) with clean unit-of-work transaction boundaries.

---

## 4. Next.js Merchant Endpoint Compatibility Analysis

### Current Implementation (`SplitVault/frontend/src/app/api/demo-merchant/charge/route.ts`)
- **Caller:** `VaultClient.simulateMerchantCharge(mandateId, amount)` in `SplitVault/frontend/src/lib/vaultClient.ts`.
- **Request:** `POST /api/demo-merchant/charge` with JSON `{ "mandateId": "<digits>", "amount": "<digits>" }` and **no `Authorization` header**.
- **Response:** `200 { "hash": "0x..." }` or `4xx/5xx { "error": string, "code": string }`.

### Can Next.js Remain a Thin Server-Side Adapter?
**Yes — with one explicit security boundary:**
- **Without changing any client-side code**, the Next.js route `POST /api/demo-merchant/charge` can forward the `{ mandateId, amount }` payload to FastAPI `POST /api/v1/merchant/charge` using a server-to-server `X-Internal-Service-Key` header (never exposed to the browser) and pass through FastAPI's exact HTTP status and `{ hash }` / `{ error, code }` JSON body.
- **Unavoidable Integration Trade-off:** Because the frozen `VaultClient.simulateMerchantCharge` does not attach a Privy JWT, FastAPI **cannot** require a user Privy JWT on the proxied demo-merchant call without modifying `VaultClient.ts`. Therefore:
  1. `POST /api/v1/merchant/charge` accepts **either** a verified Privy JWT (for direct/future authenticated callers, enforcing `caller == mandate.payer`) **or** the Next.js adapter's `X-Internal-Service-Key` + `X-Forwarded-For` (enforcing DB rate limits, replay protection, and on-chain `mandate.payee == DEMO_MERCHANT_ADDRESS`).
  2. If strict per-user JWT authorization on `simulateMerchantCharge` is desired later, the only required client-side change would be adding `Authorization: Bearer <privyToken>` in `VaultClient.simulateMerchantCharge`.
