# SplitVault — Indexer & Merchant Operations Runbook

**Network:** Base Sepolia (`chainId: 84532`)

---

## 1. Starting Services

### Local Development (Docker Compose)
```bash
cd backend
cp .env.example .env
# Fill RPC URL, contract addresses, Privy keys, and DEMO_MERCHANT_PRIVATE_KEY
docker compose up --build
```
- `migrate` runs `alembic upgrade head` automatically.
- `api` serves FastAPI on `http://localhost:8000` (`GET /api/v1/health`).
- `indexer` runs `python -m app.workers.indexer` (single-replica sequential cursor).

### Thin Next.js Adapter Wiring (Zero Client Changes)
To route `POST /api/demo-merchant/charge` through FastAPI without modifying any client-side code:
1. Set `FASTAPI_INTERNAL_URL=http://localhost:8000` (or internal service URL) in `SplitVault/frontend/.env.local`.
2. Set the same `INTERNAL_SERVICE_KEY` in both `SplitVault/frontend/.env.local` and `backend/.env`.

---

## 2. Monitoring & Health Checks

- **Health Endpoint:** `GET /api/v1/health` returns `{ ok, chainId, db, rpc, indexer: { headBlock, minCursorBlock, lagBlocks } }`.
- **Alert Thresholds:**
  - `lagBlocks > 50`: Check `splitvault-indexer` logs for `indexer_tick_failed` or RPC rate limits.
  - `db != "ok"`: Check Supabase connection pool / `DATABASE_URL`.
  - `merchant_charge_jobs` with `status = 'FAILED'` and `error_code = 'merchant-out-of-gas'`: Fund `DEMO_MERCHANT_ADDRESS` with Base Sepolia ETH.

---

## 3. Backfilling & Reorg Recovery

- **Initial Backfill:** Set `INDEXER_START_BLOCK` to the deployment block of `DeploySplitVault.s.sol`. The indexer processes `INDEXER_BATCH_BLOCKS` (default `2000`) per tick until caught up to `head - INDEXER_CONFIRMATIONS`.
- **Automatic Reorg Handling:** On every tick, `indexer.py` compares `cursor.last_block_hash` against `eth_getBlockByNumber(cursor.last_block)`. On mismatch, it logs `indexer_reorg_detected`, rolls back `INDEXER_REORG_LOOKBACK` blocks (default `12`), deletes `indexed_events` above the rollback block, and replays cleanly.
- **Manual Re-index:** Truncate `indexer_cursors` (and optionally `indexed_events`) and restart `splitvault-indexer`. Because `uq_indexed_event` deduplicates `(chain_id, tx_hash, log_index)`, re-indexing is idempotent.

---

## 4. Key Rotation & Incident Response

- **Merchant Key Compromise:** Immediately rotate `DEMO_MERCHANT_PRIVATE_KEY` in server secrets; old mandates pointing to the compromised address cannot be charged by the new key and payers can call `RecurringAllowance.revokeMandate(mandateId)` on-chain.
- **Internal Adapter Key Rotation:** Update `INTERNAL_SERVICE_KEY` in both FastAPI and Next.js server environments simultaneously.
