# SplitVault — Backend Architecture Specification

**Network:** Base Sepolia (`chainId: 84532`)  
**Constraint:** **Frontend Freeze** — The backend is designed as an **additive, non-breaking layer**. All existing `useSplitVault()` / `VaultBackend` signatures, `PoolView` / `TransferView` / `MandateView` / `Receipt` shapes, Privy + `viem` client flows, and `DemoEngine` remain 100% intact.

---

## 1. High-Level System Architecture

The target backend introduces four server-side subsystems alongside the frozen Next.js frontend and Base Sepolia contracts:

1. **Next.js Route Handlers / API Gateway (`/api/v1/*` + hardened `/api/demo-merchant/charge`):**
   - Verifies Privy access tokens (`Authorization: Bearer <privy-token>`) via `@privy-io/server-auth` / JWKS.
   - Serves fast, indexed reads (`pools`, `transfers`, `mandates`, `receipts`) from PostgreSQL, returning data shaped identically to `RawPool` / `RawTransfer` / `RawMandate` / `Receipt` so `derivePool`, `deriveTransfer`, `deriveMandate` continue to work unchanged.
   - Persists user receipts and optional off-chain metadata (notes, address-book labels) without altering on-chain truth.
2. **PostgreSQL Database (via Drizzle ORM or Prisma):**
   - Stores indexed on-chain state, event logs with exact `txHash` and block numbers, user-wallet mappings, receipts, and persistent rate-limit / job queues.
3. **Base Sepolia Event Indexer Worker:**
   - Polls `eth_getLogs` (with confirmation lag, e.g., 2–5 blocks, and reorg rollback) across `DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, and `RecurringAllowance`.
   - Upserts normalized state into PostgreSQL so `fetchPools`, `fetchTransfers`, and `fetchMandates` never hit the 200-record RPC scan ceiling.
4. **Keeper & Merchant Relayer Workers:**
   - **Transfer Finalizer:** Watches `transfers` where `status = 'pending'` and `unlock_time <= now()`, calling `ReversibleTransfer.finalizeTransfer(transferId)` automatically.
   - **Recurring Billing Scheduler:** Watches `mandates` where `active = true` and `next_charge_at <= now()` for server-managed merchants.

```mermaid
flowchart LR
    subgraph Browser["Frozen Frontend (Next.js Client)"]
        UI["React UI & Hooks (useSplitVault / useReceipts)"]
        PrivyClient["Privy Auth + Smart Wallet (viem)"]
        Demo["DemoEngine (Simulated Mode)"]
    end

    subgraph Backend["SplitVault Backend (Node.js / Next.js Server)"]
        API["REST API (/api/v1/* & /api/demo-merchant/charge)"]
        Auth["Privy JWT Verifier"]
        Indexer["Base Sepolia Event Indexer"]
        Keeper["Relayer / Keeper Workers"]
    end

    subgraph Storage["Persistence"]
        DB[("PostgreSQL")]
    end

    subgraph Chain["Base Sepolia (Chain ID 84532)"]
        RPC["Base Sepolia RPC Provider"]
        Contracts["DemoUSDC | GroupPoolEscrow | ReversibleTransfer | RecurringAllowance"]
    end

    UI --> PrivyClient
    UI -.-> Demo
    PrivyClient -- "UserOps / Signed Txs" --> Contracts
    UI -- "HTTPS + Privy JWT" --> API
    API --> Auth
    API --> DB
    Indexer -- "eth_getLogs (batched)" --> RPC
    RPC --> Contracts
    Indexer -- "Upsert State & Tx Hashes" --> DB
    Keeper -- "Query Due Jobs" --> DB
    Keeper -- "finalizeTransfer / executeCharge" --> RPC
```

---

## 2. Read & Indexing Flow (Eliminating the 200-Record RPC Scan)

Currently, `VaultClient.fetchTransfers()` and `fetchMandates()` scan `latestIds(count, 200)` directly over RPC. With the backend indexer:

1. The **Indexer Worker** tracks `last_indexed_block` in `indexer_cursors` and ingests events from Base Sepolia.
2. Each event updates the corresponding domain table (`pools`, `pool_contributions`, `transfers`, `mandates`, `mandate_charges`) **and** records the exact `tx_hash` in `indexed_events`.
3. Indexed API endpoints (`GET /api/v1/pools`, `GET /api/v1/transfers`, `GET /api/v1/mandates`) query PostgreSQL with `WHERE sender_address = $1 OR recipient_address = $1` (no 200-item ceiling) and return `Raw*` records + `txHash` metadata.
4. `VaultClient` (or a thin adapter behind `VaultBackend`) can fetch from `/api/v1/*` and fall back to direct RPC if the API is unavailable, keeping `VaultBackend` signatures identical.

```mermaid
sequenceDiagram
    participant Chain as Base Sepolia Contracts
    participant Indexer as Event Indexer Worker
    participant DB as PostgreSQL
    participant API as Backend API
    participant Client as VaultClient (Browser)

    Chain->>Indexer: eth_getLogs (PoolCreated, Contributed, TransferInitiated, ...)
    Indexer->>DB: Upsert domain row + insert indexed_events (tx_hash, block_number)
    Client->>API: GET /api/v1/transfers (Authorization: Bearer <privy-jwt>)
    API->>API: Verify Privy JWT & resolve wallet address
    API->>DB: SELECT * FROM transfers WHERE sender = $1 OR recipient = $1 ORDER BY id DESC LIMIT 50
    DB-->>API: Matching rows + latest tx_hash
    API-->>Client: JSON payload (RawTransfer[] + txHashes)
    Client->>Client: deriveTransfer(raw, user, now) -> TransferView[]
```

---

## 3. Write, Receipt Persistence & Relayer Flow

Because users sign transactions with their own Privy Smart Wallet (or embedded EOA), **on-chain writes remain non-custodial** on the client. The backend complements writes in three ways:

1. **Receipt Sync:** After `VaultClient` confirms a transaction on-chain, it can `POST /api/v1/receipts` with the `txHash`, `kind`, `refId`, and `event`. The server verifies the transaction receipt on Base Sepolia (or matches it against `indexed_events`) before persisting to `tx_receipts`, making receipts cross-device.
2. **Auto-Finalization Keeper:** For `ReversibleTransfer`, once `unlock_time <= NOW()`, the Keeper submits `finalizeTransfer(transferId)` using a funded relayer wallet, since `finalizeTransfer` is permissionless on-chain.
3. **Hardened Merchant Charge API:** `POST /api/demo-merchant/charge` verifies the caller's Privy JWT, checks that the caller is the `payer` of the target mandate (or an authorized admin), enforces PostgreSQL-backed rate limiting, and logs every attempt in `merchant_charge_jobs`.

```mermaid
sequenceDiagram
    participant User as User (Privy Smart Wallet)
    participant Contract as ReversibleTransfer.sol
    participant Indexer as Event Indexer
    participant DB as PostgreSQL
    participant Keeper as Auto-Finalize Keeper

    User->>Contract: initiateTransfer(recipient, amount, 600s, note)
    Contract-->>User: TxReceipt (TransferInitiated)
    Indexer->>Contract: Poll eth_getLogs
    Indexer->>DB: INSERT transfers (status='pending', unlock_time=T+600)
    Note over DB,Keeper: 10 minutes elapse (status still 'pending')
    Keeper->>DB: SELECT due pending transfers WHERE unlock_time <= NOW()
    Keeper->>Contract: finalizeTransfer(transferId)
    Contract-->>Keeper: TransferFinalized
    Indexer->>DB: UPDATE transfers SET status='finalized'
```

---

## 4. Non-Breaking Integration Strategy

| Layer | Frozen Component | Backend Integration Point |
| :--- | :--- | :--- |
| **Auth** | `LiveWeb3Provider.tsx` (`PrivyProvider`) | Client obtains Privy access token (`getAccessToken()`) and passes it in `Authorization: Bearer <token>` to `/api/v1/*`. |
| **Reads** | `VaultClient.fetchPools/Transfers/Mandates` | Can read from `GET /api/v1/pools`, `/transfers`, `/mandates` (with direct RPC fallback), still returning `PoolView[]`, `TransferView[]`, `MandateView[]`. |
| **Receipts** | `ReceiptsProvider` (`useReceipts.tsx`) | Hydrates from `GET /api/v1/receipts` on login and syncs new receipts via `POST /api/v1/receipts`, while keeping `localStorage` as an offline cache. |
| **Demo Mode** | `DemoBridge` + `DemoEngine` | Completely bypassed by backend APIs; `DemoEngine` remains 100% client-side in-memory. |
