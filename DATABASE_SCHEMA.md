# SplitVault — PostgreSQL Database Schema

**Target Engine:** PostgreSQL 15+  
**Conventions:**
- All EVM addresses are stored lowercase `CHAR(42)` (`0x` + 40 hex chars) with `CHECK (addr ~ '^0x[0-9a-f]{40}$')`.
- All token amounts (`USDC`, 6 decimals) are stored as `NUMERIC(78, 0)` to match Solidity `uint256` without precision loss.
- All on-chain IDs (`poolId`, `transferId`, `mandateId`) are stored as `BIGINT` (or `NUMERIC(78, 0)` if unbounded; `BIGINT` covers $9 \times 10^{18}$ IDs).
- Timestamps are stored as `TIMESTAMPTZ` (and on-chain Unix seconds as `BIGINT` where exact block-timestamp parity is needed).

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ wallets : "owns"
    users ||--o{ tx_receipts : "has"
    wallets ||--o{ pools : "creates"
    pools ||--o{ pool_contributions : "receives"
    wallets ||--o{ pool_contributions : "contributes"
    wallets ||--o{ transfers : "sends_or_receives"
    wallets ||--o{ mandates : "pays_or_receives"
    mandates ||--o{ mandate_charges : "billed_by"
    mandates ||--o{ merchant_charge_jobs : "scheduled_for"

    users {
        uuid id PK
        text privy_did UK
        text email
        timestamptz created_at
    }
    wallets {
        char42 address PK
        uuid user_id FK
        text wallet_type
        timestamptz created_at
    }
    pools {
        bigint id PK
        char42 creator_address
        char42 vendor_address
        varchar128 title
        numeric target_amount
        numeric total_deposited
        bigint deadline_unix
        boolean settled
        boolean cancelled
    }
    pool_contributions {
        bigint pool_id PK
        char42 contributor_address PK
        numeric amount
        numeric refunded_amount
    }
    transfers {
        bigint id PK
        char42 sender_address
        char42 recipient_address
        numeric amount
        varchar280 note
        bigint unlock_time_unix
        smallint status
    }
    mandates {
        bigint id PK
        char42 payer_address
        char42 payee_address
        varchar100 label
        numeric max_amount_per_period
        bigint period_seconds
        bigint last_charged_at_unix
        numeric total_charged
        boolean active
    }
    mandate_charges {
        uuid id PK
        bigint mandate_id FK
        numeric amount
        char66 tx_hash UK
        bigint charged_at_unix
    }
    tx_receipts {
        uuid id PK
        char42 wallet_address
        text kind
        text ref_id
        text event
        char66 tx_hash
    }
```

---

## 2. Table Definitions

### 2.1 `users`
Maps Privy authenticated identities to SplitVault user records.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | Internal user ID |
| `privy_did` | `TEXT` | `NOT NULL UNIQUE` | Privy DID (`did:privy:...`) |
| `email` | `TEXT` | `NULL` | Email from Privy (`email` or `google.email`) |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |

- **Indexes:** `UNIQUE (privy_did)`, `INDEX idx_users_email (email) WHERE email IS NOT NULL`.

---

### 2.2 `wallets`
Tracks embedded and smart wallets linked to a user.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `address` | `CHAR(42)` | `PRIMARY KEY`, `CHECK (address ~ '^0x[0-9a-f]{40}$')` | Lowercase EVM address |
| `user_id` | `UUID` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | |
| `wallet_type` | `TEXT` | `NOT NULL CHECK (wallet_type IN ('smart_wallet', 'embedded_eoa', 'external'))` | Matches Privy wallet type |
| `is_primary` | `BOOLEAN` | `NOT NULL DEFAULT true` | |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |

- **Indexes:** `INDEX idx_wallets_user_id (user_id)`.

---

### 2.3 `pools`
Indexed state of `GroupPoolEscrow.sol`.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | `PRIMARY KEY` | On-chain `poolId` (starts at 1) |
| `creator_address` | `CHAR(42)` | `NOT NULL` | Pool creator |
| `vendor_address` | `CHAR(42)` | `NOT NULL` | Payout recipient |
| `title` | `VARCHAR(128)` | `NOT NULL` | Matches `MAX_TITLE_LENGTH = 128` |
| `target_amount` | `NUMERIC(78, 0)` | `NOT NULL CHECK (target_amount > 0)` | USDC base units |
| `total_deposited` | `NUMERIC(78, 0)` | `NOT NULL DEFAULT 0` | |
| `total_refunded` | `NUMERIC(78, 0)` | `NOT NULL DEFAULT 0` | |
| `deadline_unix` | `BIGINT` | `NOT NULL` | Unix seconds |
| `expected_participants` | `INTEGER` | `NOT NULL CHECK (expected_participants > 0)` | |
| `participant_count` | `INTEGER` | `NOT NULL DEFAULT 0` | |
| `settled` | `BOOLEAN` | `NOT NULL DEFAULT false` | |
| `cancelled` | `BOOLEAN` | `NOT NULL DEFAULT false` | |
| `created_tx_hash` | `CHAR(66)` | `NOT NULL` | `PoolCreated` tx |
| `settled_tx_hash` | `CHAR(66)` | `NULL` | `PoolSettled` tx |
| `cancelled_tx_hash` | `CHAR(66)` | `NULL` | `PoolCancelled` tx |
| `created_block` | `BIGINT` | `NOT NULL` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |

- **Indexes:**
  - `INDEX idx_pools_creator (creator_address, id DESC)`
  - `INDEX idx_pools_vendor (vendor_address, id DESC)`
  - `INDEX idx_pools_open_deadline (deadline_unix) WHERE NOT settled AND NOT cancelled`

---

### 2.4 `pool_contributions`
Per-user contribution state for each pool (`contributions[poolId][user]`).

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `pool_id` | `BIGINT` | `NOT NULL REFERENCES pools(id) ON DELETE CASCADE` | |
| `contributor_address` | `CHAR(42)` | `NOT NULL` | |
| `amount` | `NUMERIC(78, 0)` | `NOT NULL DEFAULT 0` | Active unrefunded contribution |
| `refunded_amount` | `NUMERIC(78, 0)` | `NOT NULL DEFAULT 0` | Cumulative refunded |
| `last_tx_hash` | `CHAR(66)` | `NOT NULL` | Latest `Contributed` or `RefundClaimed` tx |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |

- **Primary Key:** `PRIMARY KEY (pool_id, contributor_address)`
- **Indexes:** `INDEX idx_pool_contrib_user (contributor_address, pool_id DESC)`

---

### 2.5 `transfers`
Indexed state of `ReversibleTransfer.sol`.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | `PRIMARY KEY` | On-chain `transferId` |
| `sender_address` | `CHAR(42)` | `NOT NULL` | |
| `recipient_address` | `CHAR(42)` | `NOT NULL` | |
| `amount` | `NUMERIC(78, 0)` | `NOT NULL CHECK (amount > 0)` | |
| `note` | `VARCHAR(280)` | `NOT NULL DEFAULT ''` | Matches `MAX_NOTE_LENGTH = 280` |
| `created_at_unix` | `BIGINT` | `NOT NULL` | |
| `unlock_time_unix` | `BIGINT` | `NOT NULL` | |
| `status` | `SMALLINT` | `NOT NULL CHECK (status IN (0, 1, 2))` | `0=Pending, 1=Finalized, 2=Cancelled` |
| `finalized_early` | `BOOLEAN` | `NULL` | From `TransferFinalized` |
| `initiated_tx_hash` | `CHAR(66)` | `NOT NULL` | |
| `resolved_tx_hash` | `CHAR(66)` | `NULL` | `TransferFinalized` or `TransferCancelled` |
| `created_block` | `BIGINT` | `NOT NULL` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |

- **Indexes:**
  - `INDEX idx_transfers_sender (sender_address, id DESC)`
  - `INDEX idx_transfers_recipient (recipient_address, id DESC)`
  - `INDEX idx_transfers_due_finalize (unlock_time_unix) WHERE status = 0` (used by Keeper)

---

### 2.6 `mandates`
Indexed state of `RecurringAllowance.sol`.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `BIGINT` | `PRIMARY KEY` | On-chain `mandateId` |
| `payer_address` | `CHAR(42)` | `NOT NULL` | |
| `payee_address` | `CHAR(42)` | `NOT NULL` | |
| `label` | `VARCHAR(100)` | `NOT NULL` | Matches `MAX_LABEL_LENGTH = 100` |
| `max_amount_per_period` | `NUMERIC(78, 0)` | `NOT NULL CHECK (max_amount_per_period > 0)` | |
| `period_seconds` | `BIGINT` | `NOT NULL CHECK (period_seconds > 0)` | |
| `last_charged_at_unix` | `BIGINT` | `NOT NULL DEFAULT 0` | `0` = never charged |
| `next_charge_at_unix` | `BIGINT` | `NOT NULL DEFAULT 0` | `0` if never charged, else `last + period` |
| `total_charged` | `NUMERIC(78, 0)` | `NOT NULL DEFAULT 0` | |
| `active` | `BOOLEAN` | `NOT NULL DEFAULT true` | |
| `created_tx_hash` | `CHAR(66)` | `NOT NULL` | |
| `revoked_tx_hash` | `CHAR(66)` | `NULL` | |
| `created_block` | `BIGINT` | `NOT NULL` | |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |

- **Indexes:**
  - `INDEX idx_mandates_payer (payer_address, id DESC)`
  - `INDEX idx_mandates_payee (payee_address, id DESC)`
  - `INDEX idx_mandates_due_charge (next_charge_at_unix) WHERE active = true`

---

### 2.7 `mandate_charges`
Immutable log of every `MandateCharged` event.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `mandate_id` | `BIGINT` | `NOT NULL REFERENCES mandates(id) ON DELETE CASCADE` | |
| `amount` | `NUMERIC(78, 0)` | `NOT NULL` | |
| `charged_at_unix` | `BIGINT` | `NOT NULL` | |
| `next_charge_at_unix` | `BIGINT` | `NOT NULL` | |
| `tx_hash` | `CHAR(66)` | `NOT NULL UNIQUE` | |
| `block_number` | `BIGINT` | `NOT NULL` | |

- **Indexes:** `INDEX idx_mandate_charges_mandate (mandate_id, charged_at_unix DESC)`

---

### 2.8 `tx_receipts`
Cross-device persistence for `Receipt` objects (`SplitVault/frontend/src/lib/receipts.ts`).

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `UUID` | `PRIMARY KEY DEFAULT gen_random_uuid()` | |
| `wallet_address` | `CHAR(42)` | `NOT NULL` | Owner wallet |
| `kind` | `TEXT` | `NOT NULL CHECK (kind IN ('pool', 'transfer', 'subscription', 'funds'))` | |
| `ref_id` | `TEXT` | `NULL` | `poolId`, `transferId`, `mandateId`, or `NULL` |
| `event` | `TEXT` | `NOT NULL` | e.g. `created`, `contributed`, `cancelled` |
| `title` | `TEXT` | `NOT NULL` | |
| `summary` | `TEXT` | `NOT NULL` | |
| `amount` | `NUMERIC(78, 0)` | `NULL` | |
| `direction` | `TEXT` | `NOT NULL CHECK (direction IN ('out', 'in', 'none'))` | |
| `status_label` | `TEXT` | `NOT NULL` | |
| `tone` | `TEXT` | `NOT NULL CHECK (tone IN ('success', 'pending', 'neutral', 'danger'))` | |
| `at_unix` | `BIGINT` | `NOT NULL` | |
| `at_label` | `TEXT` | `NOT NULL` | |
| `tx_hash` | `CHAR(66)` | `NULL` | Verified on Base Sepolia |
| `details_json` | `JSONB` | `NOT NULL DEFAULT '[]'` | `ReceiptLine[]` |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT now()` | |

- **Indexes:**
  - `INDEX idx_receipts_wallet_at (wallet_address, at_unix DESC)`
  - `UNIQUE INDEX idx_receipts_dedup (wallet_address, kind, COALESCE(ref_id, ''), event, COALESCE(tx_hash, ''))`

---

### 2.9 `indexed_events` & `indexer_cursors`
Raw event log + block cursor for idempotent indexing and reorg recovery.

- **`indexer_cursors`**: `(contract_address CHAR(42) PRIMARY KEY, chain_id INTEGER NOT NULL, last_block BIGINT NOT NULL, last_block_hash CHAR(66) NOT NULL, updated_at TIMESTAMPTZ NOT NULL)`
- **`indexed_events`**: `(id BIGSERIAL PRIMARY KEY, chain_id INTEGER NOT NULL, contract_address CHAR(42) NOT NULL, event_name TEXT NOT NULL, block_number BIGINT NOT NULL, block_hash CHAR(66) NOT NULL, tx_hash CHAR(66) NOT NULL, log_index INTEGER NOT NULL, args_json JSONB NOT NULL, processed_at TIMESTAMPTZ NOT NULL DEFAULT now())`
  - **Unique Constraint:** `UNIQUE (chain_id, tx_hash, log_index)` (guarantees idempotency).
  - **Index:** `INDEX idx_events_block (contract_address, block_number DESC)`.

---

### 2.10 `rate_limits` & `merchant_charge_jobs`
Replaces the in-memory `Map` in `app/api/demo-merchant/charge/route.ts` and tracks relayer executions.

- **`rate_limits`**: `(key TEXT PRIMARY KEY, window_start TIMESTAMPTZ NOT NULL, hit_count INTEGER NOT NULL)`
- **`merchant_charge_jobs`**: `(id UUID PRIMARY KEY, mandate_id BIGINT NOT NULL REFERENCES mandates(id), requested_by_user_id UUID REFERENCES users(id), amount NUMERIC(78, 0) NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'submitted', 'confirmed', 'failed')), tx_hash CHAR(66), error_code TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`
  - **Index:** `INDEX idx_charge_jobs_mandate (mandate_id, created_at DESC)`.
