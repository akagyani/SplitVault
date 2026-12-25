"""Base Sepolia event indexer worker for DemoUSDC, GroupPoolEscrow, ReversibleTransfer, and RecurringAllowance."""

import asyncio
from time import perf_counter

from app.core.config import Settings, get_settings
from app.core.logging import configure_logging, get_logger
from app.core.security import normalize_address
from app.db.session import dispose_engine, get_session_factory
from app.models.operations import IndexedEvent, IndexerCursor
from app.repositories.vault_repo import VaultRepository
from app.services.blockchain.contracts import ContractReadService
from app.services.blockchain.provider import BlockchainProviderService
from app.services.mandates.mandate_service import MandateService
from app.services.pools.pool_service import PoolService
from app.services.transfers.transfer_service import TransferService

logger = get_logger(__name__)

_ZERO_HASH = "0x" + "0" * 64


async def index_once(
    settings: Settings,
    contracts: ContractReadService,
    *,
    repo: VaultRepository | None = None,
) -> dict[str, int]:
    """Run one idempotent indexing pass across all 4 SplitVault contracts with reorg detection."""
    head_block, _ = await contracts.get_latest_block()
    safe_head = max(0, head_block - settings.indexer_confirmations)
    processed_counts: dict[str, int] = {}

    targets = [
        ("DemoUSDC", settings.demo_usdc_address),
        ("GroupPoolEscrow", settings.group_pool_address),
        ("ReversibleTransfer", settings.reversible_transfer_address),
        ("RecurringAllowance", settings.recurring_allowance_address),
    ]

    async def _run_with_repo(active_repo: VaultRepository) -> None:
        pool_svc = PoolService(active_repo, settings.chain_id)
        transfer_svc = TransferService(active_repo, settings.chain_id)
        mandate_svc = MandateService(active_repo, settings.chain_id)

        for abi_name, raw_addr in targets:
            if not raw_addr:
                continue
            addr = normalize_address(raw_addr)
            cursor = await active_repo.get_cursor(addr)

            # Reorg detection: verify stored block hash at cursor.last_block
            if cursor is not None and cursor.last_block > 0:
                chain_hash = await contracts.get_block_hash(cursor.last_block)
                if chain_hash.lower() != cursor.last_block_hash.lower():
                    rollback_to = max(0, cursor.last_block - settings.indexer_reorg_lookback)
                    rollback_hash = (
                        await contracts.get_block_hash(rollback_to) if rollback_to > 0 else _ZERO_HASH
                    )
                    logger.warning(
                        "indexer_reorg_detected",
                        contract=abi_name,
                        cursor_block=cursor.last_block,
                        rollback_to=rollback_to,
                    )
                    await active_repo.delete_events_after_block(addr, rollback_to)
                    await active_repo.upsert_cursor(
                        IndexerCursor(
                            contract_address=addr,
                            chain_id=settings.chain_id,
                            last_block=rollback_to,
                            last_block_hash=rollback_hash,
                        )
                    )
                    cursor = await active_repo.get_cursor(addr)

            from_block = (cursor.last_block + 1) if cursor is not None else settings.indexer_start_block
            if from_block > safe_head:
                processed_counts[abi_name] = 0
                continue

            to_block = min(safe_head, from_block + settings.indexer_batch_blocks - 1)
            events = await contracts.get_contract_events(abi_name, addr, from_block, to_block)
            count = 0
            for evt in events:
                inserted = await active_repo.record_indexed_event(
                    IndexedEvent(
                        chain_id=settings.chain_id,
                        contract_address=addr,
                        event_name=evt["event_name"],
                        block_number=evt["block_number"],
                        block_hash=evt["block_hash"],
                        tx_hash=evt["tx_hash"],
                        log_index=evt["log_index"],
                        args_json=evt["args"],
                    )
                )
                if not inserted:
                    continue
                if abi_name == "GroupPoolEscrow":
                    await pool_svc.apply_event(addr, evt)
                elif abi_name == "ReversibleTransfer":
                    await transfer_svc.apply_event(addr, evt)
                elif abi_name == "RecurringAllowance":
                    await mandate_svc.apply_event(addr, evt)
                # DemoUSDC events (FaucetClaimed, MintedTo, Transfer, Approval) are persisted in indexed_events
                count += 1

            to_block_hash = await contracts.get_block_hash(to_block) if to_block > 0 else _ZERO_HASH
            await active_repo.upsert_cursor(
                IndexerCursor(
                    contract_address=addr,
                    chain_id=settings.chain_id,
                    last_block=to_block,
                    last_block_hash=to_block_hash,
                )
            )
            processed_counts[abi_name] = count

    if repo is not None:
        await _run_with_repo(repo)
    else:
        factory = get_session_factory()
        async with factory() as session:
            await _run_with_repo(VaultRepository(session))

    return processed_counts


async def run_worker(*, manage_engine: bool = True) -> None:
    """Long-running indexer loop with exponential backoff on RPC outages."""
    settings = get_settings()
    if manage_engine:
        configure_logging(settings.log_level)
    provider = BlockchainProviderService(settings)
    contracts = ContractReadService(provider, settings)
    logger.info("indexer_started", chain_id=settings.chain_id)

    consecutive_failures = 0
    try:
        while True:
            started_at = perf_counter()
            try:
                counts = await index_once(settings, contracts)
                consecutive_failures = 0
                logger.info(
                    "indexer_tick", counts=counts,
                    duration_ms=round((perf_counter() - started_at) * 1000, 3),
                )
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                consecutive_failures += 1
                backoff = min(60.0, settings.indexer_poll_seconds * (2 ** min(consecutive_failures, 4)))
                logger.error(
                    "indexer_tick_failed", error_type=type(exc).__name__,
                    duration_ms=round((perf_counter() - started_at) * 1000, 3),
                    consecutive_failures=consecutive_failures, retry_in_seconds=backoff,
                )
                await asyncio.sleep(backoff)
                continue
            await asyncio.sleep(settings.indexer_poll_seconds)
    finally:
        if manage_engine:
            await dispose_engine()


if __name__ == "__main__":
    asyncio.run(run_worker())
