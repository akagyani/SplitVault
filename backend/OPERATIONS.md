# SplitVault Backend — Operations

## Indexer Worker (`app/workers/indexer.py`)
- Monitors `DemoUSDC`, `GroupPoolEscrow`, `ReversibleTransfer`, and `RecurringAllowance`.
- Uses `INDEXER_CONFIRMATIONS=2` behind chain head and verifies `cursor.last_block_hash` every tick.
- Automatically rolls back `INDEXER_REORG_LOOKBACK=12` blocks on reorg and replays idempotently via `uq_indexed_event`.
- Backfill from deployment block by setting `INDEXER_START_BLOCK` before first run.

## Merchant Charge Lifecycle (`app/services/merchant/merchant_service.py`)
- `PENDING` → `SUBMITTED` (with `tx_hash`) → `CONFIRMED` (after `MandateCharged` event verified + `TxReceipt` saved) or `FAILED` (with `error_code`).
- Monitor `merchant_charge_jobs` where `status = 'FAILED'` and `GET /api/v1/health` `indexer.lagBlocks`.
