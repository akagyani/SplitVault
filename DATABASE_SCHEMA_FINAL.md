# SplitVault — Finalized Database Schema (Supabase PostgreSQL + Alembic)

**Engine:** Supabase PostgreSQL 15+  
**Driver / ORM:** `asyncpg` + SQLAlchemy 2.x (Async) + Alembic migrations  
**Authority Rule:** Tables store indexed on-chain state and application metadata only. On-chain smart contracts remain authoritative for all financial state.

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    users ||--o{ wallets : "owns"
    users ||--o{ merchant_charge_jobs : "initiates"
    wallets ||--o{ pools : "creates"
    pools ||--o{ pool_contributions : "receives"
    wallets ||--o{ pool_contributions : "contributes"
    wallets ||--o{ transfers : "participates"
    wallets ||--o{ mandates : "authorizes"
    mandates ||--o{ mandate_charges : "records"
    mandates ||--o{ merchant_charge_jobs : "targets"
    wallets ||--o{ tx_receipts : "owns"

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
        boolean is_primary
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
        bigint unlock_time_unix
        smallint status
    }
    mandates {
        bigint id PK
        char42 payer_address
        char42 payee_address
        numeric max_amount_per_period
        bigint period_seconds
        boolean active
    }
    mandate_charges {
        uuid id PK
        bigint mandate_id FK
        numeric amount
        char66 tx_hash UK
    }
    tx_receipts {
        uuid id PK
        char42 wallet_address
        text kind
        text ref_id
        char66 tx_hash
    }
    idempotency_keys {
        text scope PK
        text key PK
        char64 request_hash
        integer response_status
    }
```

---

## 2. Tables, Constraints & Indexes

### Identity & Wallets
- **`users`**:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `privy_did TEXT NOT NULL UNIQUE`
  - `email TEXT NULL`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- **`wallets`**:
  - `address CHAR(42) PRIMARY KEY CHECK (address ~ '^0x[0-9a-f]{40}$')`
  - `user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE`
  - `wallet_type TEXT NOT NULL CHECK (wallet_type IN ('smart_wallet', 'embedded_eoa', 'external'))`
  - `is_primary BOOLEAN NOT NULL DEFAULT true`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - Index: `idx_wallets_user_id (user_id)`

### Indexed Contract Projections
- **`pools`** (`GroupPoolEscrow.sol`):
  - `id BIGINT PRIMARY KEY`
  - `creator_address CHAR(42) NOT NULL`, `vendor_address CHAR(42) NOT NULL`
  - `title VARCHAR(128) NOT NULL`
  - `target_amount NUMERIC(78,0) NOT NULL CHECK (target_amount > 0)`
  - `total_deposited NUMERIC(78,0) NOT NULL DEFAULT 0`, `total_refunded NUMERIC(78,0) NOT NULL DEFAULT 0`
  - `deadline_unix BIGINT NOT NULL`
  - `expected_participants INTEGER NOT NULL CHECK (expected_participants > 0)`, `participant_count INTEGER NOT NULL DEFAULT 0`
  - `settled BOOLEAN NOT NULL DEFAULT false`, `cancelled BOOLEAN NOT NULL DEFAULT false`
  - `created_tx_hash CHAR(66) NOT NULL`, `settled_tx_hash CHAR(66) NULL`, `cancelled_tx_hash CHAR(66) NULL`
  - `created_block BIGINT NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - Indexes: `idx_pools_creator (creator_address, id DESC)`, `idx_pools_open_deadline (deadline_unix) WHERE NOT settled AND NOT cancelled`

- **`pool_contributions`**:
  - `pool_id BIGINT NOT NULL REFERENCES pools(id) ON DELETE CASCADE`, `contributor_address CHAR(42) NOT NULL`
  - `PRIMARY KEY (pool_id, contributor_address)`
  - `amount NUMERIC(78,0) NOT NULL DEFAULT 0`, `refunded_amount NUMERIC(78,0) NOT NULL DEFAULT 0`
  - `last_tx_hash CHAR(66) NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - Index: `idx_pool_contrib_user (contributor_address, pool_id DESC)`

- **`transfers`** (`ReversibleTransfer.sol`):
  - `id BIGINT PRIMARY KEY`
  - `sender_address CHAR(42) NOT NULL`, `recipient_address CHAR(42) NOT NULL`
  - `amount NUMERIC(78,0) NOT NULL CHECK (amount > 0)`, `note VARCHAR(280) NOT NULL DEFAULT ''`
  - `created_at_unix BIGINT NOT NULL`, `unlock_time_unix BIGINT NOT NULL`
  - `status SMALLINT NOT NULL CHECK (status IN (0, 1, 2))`, `finalized_early BOOLEAN NULL`
  - `initiated_tx_hash CHAR(66) NOT NULL`, `resolved_tx_hash CHAR(66) NULL`
  - `created_block BIGINT NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - Indexes: `idx_transfers_sender (sender_address, id DESC)`, `idx_transfers_recipient (recipient_address, id DESC)`, `idx_transfers_due_finalize (unlock_time_unix) WHERE status = 0`

- **`mandates`** (`RecurringAllowance.sol`):
  - `id BIGINT PRIMARY KEY`
  - `payer_address CHAR(42) NOT NULL`, `payee_address CHAR(42) NOT NULL`
  - `label VARCHAR(100) NOT NULL`, `max_amount_per_period NUMERIC(78,0) NOT NULL CHECK (max_amount_per_period > 0)`
  - `period_seconds BIGINT NOT NULL CHECK (period_seconds > 0)`
  - `last_charged_at_unix BIGINT NOT NULL DEFAULT 0`, `next_charge_at_unix BIGINT NOT NULL DEFAULT 0`
  - `total_charged NUMERIC(78,0) NOT NULL DEFAULT 0`, `active BOOLEAN NOT NULL DEFAULT true`
  - `created_tx_hash CHAR(66) NOT NULL`, `revoked_tx_hash CHAR(66) NULL`
  - `created_block BIGINT NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - Indexes: `idx_mandates_payer (payer_address, id DESC)`, `idx_mandates_payee (payee_address, id DESC)`, `idx_mandates_due_charge (next_charge_at_unix) WHERE active = true`

- **`mandate_charges`**:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `mandate_id BIGINT NOT NULL REFERENCES mandates(id) ON DELETE CASCADE`
  - `amount NUMERIC(78,0) NOT NULL`, `charged_at_unix BIGINT NOT NULL`, `next_charge_at_unix BIGINT NOT NULL`
  - `tx_hash CHAR(66) NOT NULL UNIQUE`, `block_number BIGINT NOT NULL`
  - Index: `idx_mandate_charges_mandate (mandate_id, charged_at_unix DESC)`

### Receipts, Indexing, Idempotency & Operations
- **`tx_receipts`**: `(id UUID PK, wallet_address CHAR(42), kind TEXT, ref_id TEXT, event TEXT, title TEXT, summary TEXT, amount NUMERIC(78,0), direction TEXT, status_label TEXT, tone TEXT, at_unix BIGINT, at_label TEXT, tx_hash CHAR(66), details_json JSONB, created_at TIMESTAMPTZ)`
  - Unique Index: `idx_receipts_dedup (wallet_address, kind, COALESCE(ref_id, ''), event, COALESCE(tx_hash, ''))`
- **`indexer_cursors`**: `(contract_address CHAR(42) PK, chain_id INTEGER, last_block BIGINT, last_block_hash CHAR(66), updated_at TIMESTAMPTZ)`
- **`indexed_events`**: `(id BIGSERIAL PK, chain_id INTEGER, contract_address CHAR(42), event_name TEXT, block_number BIGINT, block_hash CHAR(66), tx_hash CHAR(66), log_index INTEGER, args_json JSONB, processed_at TIMESTAMPTZ)`
  - Unique: `UNIQUE (chain_id, tx_hash, log_index)`
- **`idempotency_keys`**: `(scope TEXT, key TEXT, request_hash CHAR(64) NOT NULL, response_status INTEGER NOT NULL, response_body JSONB NOT NULL, expires_at TIMESTAMPTZ NOT NULL, PRIMARY KEY (scope, key))`
- **`rate_limits`**: `(key TEXT PRIMARY KEY, window_start TIMESTAMPTZ NOT NULL, hit_count INTEGER NOT NULL)`
- **`merchant_charge_jobs`**: `(id UUID PK, mandate_id BIGINT REFERENCES mandates(id), requested_by_user_id UUID REFERENCES users(id), amount NUMERIC(78,0), status TEXT, tx_hash CHAR(66), error_code TEXT, created_at TIMESTAMPTZ)`

---

## 3. Alembic & Supabase RLS Strategy

- **Migrations:** Managed exclusively by Alembic (`alembic upgrade head`) using `asyncpg` against Supabase's direct connection string (port `5432`, `ssl=require`) rather than the transaction pooler (`6543`) for DDL locks.
- **RLS:** `ALTER TABLE <name> ENABLE ROW LEVEL SECURITY;` is applied in the initial Alembic migration for all 13 tables so Supabase PostgREST (`anon` key) has zero unintended access.
