"""Base Sepolia event indexer worker for DemoUSDC, GroupPoolEscrow, ReversibleTransfer, and RecurringAllowance."""

import asyncio
from time import perf_counter

from app.core.config import Settings, get_settings
from app.core.exceptions import ServiceUnavailableError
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

# Legacy cursor hashes may omit the 0x prefix. Compare their actual bytes.
def _hash_key(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("Invalid block hash.")
    value = value.lower().removeprefix("0x")
    if len(value) != 64 or any(c not in "0123456789abcdef" for c in value):
        raise ValueError("Invalid block hash.")
    return value


def configured_contracts(settings: Settings) -> dict[str, str]:
    targets = {
        "DemoUSDC": settings.demo_usdc_address,
        "GroupPoolEscrow": settings.group_pool_address,
        "ReversibleTransfer": settings.reversible_transfer_address,
        "RecurringAllowance": settings.recurring_allowance_address,
    }
    result = {name: normalize_address(addr) for name, addr in targets.items() if addr}
    if len(set(result.values())) != len(result):
        raise ValueError("Indexer contract addresses must be distinct.")
    return result


class IndexerRecoveryRequired(RuntimeError):
    """Do not advance or delete state when the existing history is untrusted."""


async def index_once(
    settings: Settings,
    contracts: ContractReadService,
    *,
    repo: VaultRepository | None = None,
) -> dict[str, int]:
    """Commit each contract's event ledger, projections and cursor atomically."""
    targets = configured_contracts(settings)
    if not targets:
        return {}
    head_block, _ = await contracts.get_latest_block()
    safe_head = head_block - settings.indexer_confirmations
    processed_counts: dict[str, int] = {}

    async def _run_with_repo(active_repo: VaultRepository) -> None:
        services = {
            "GroupPoolEscrow": PoolService(active_repo, settings.chain_id),
            "ReversibleTransfer": TransferService(active_repo, settings.chain_id),
            "RecurringAllowance": MandateService(active_repo, settings.chain_id),
        }

        for abi_name, addr in targets.items():
            async with active_repo.indexer_transaction():
                cursor = await active_repo.get_cursor(addr)
                checkpoint = cursor.last_block if cursor is not None else None
                previous_hash = None
                if cursor is not None:
                    if cursor.chain_id != settings.chain_id:
                        raise IndexerRecoveryRequired("Cursor belongs to a different chain.")
                    if cursor.last_block > head_block:
                        raise ServiceUnavailableError("RPC is behind the stored checkpoint.", code="indexer-rpc-behind")
                    previous_hash = _hash_key(await contracts.get_block_hash(cursor.last_block))
                    if previous_hash != _hash_key(cursor.last_block_hash):
                        logger.error("indexer_reorg_detected", contract=abi_name, cursor_block=cursor.last_block)
                        raise IndexerRecoveryRequired("Checkpoint changed; verify chain and rebuild the affected index.")
                if await active_repo.has_uncheckpointed_events(addr, checkpoint if checkpoint is not None else -1):
                    logger.error("indexer_uncheckpointed_events", contract=abi_name)
                    raise IndexerRecoveryRequired("Legacy uncheckpointed events require a scoped rebuild.")

                from_block = checkpoint + 1 if checkpoint is not None else settings.indexer_start_block
                if from_block > safe_head:
                    processed_counts[abi_name] = 0
                    continue

                to_block = min(safe_head, from_block + settings.indexer_batch_blocks - 1)
                end_hash = _hash_key(await contracts.get_block_hash(to_block))
                events = await contracts.get_contract_events(abi_name, addr, from_block, to_block)
                seen: dict[tuple[int, int], dict] = {}
                for evt in events:
                    block, log_index = evt["block_number"], evt["log_index"]
                    if not isinstance(block, int) or not isinstance(log_index, int):
                        raise ValueError("Invalid event position.")
                    if not from_block <= block <= to_block or log_index < 0:
                        raise ValueError("Event outside requested block range.")
                    position = (block, log_index)
                    if position in seen and seen[position] != evt:
                        raise ValueError("Conflicting events at the same block/log position.")
                    seen[position] = evt

                # RPC log order is not trusted. Verify each event-bearing block
                # once, then recheck the end/checkpoint hashes before commit.
                block_hashes = {to_block: end_hash}
                count = 0
                for (block, _), evt in sorted(seen.items()):
                    if block not in block_hashes:
                        block_hashes[block] = _hash_key(await contracts.get_block_hash(block))
                    if _hash_key(evt["block_hash"]) != block_hashes[block]:
                        raise ServiceUnavailableError("Event block hash changed.", code="indexer-chain-changed")
                    _hash_key(evt["tx_hash"])
                    inserted = await active_repo.record_indexed_event(
                        IndexedEvent(
                            chain_id=settings.chain_id,
                            contract_address=addr,
                            event_name=evt["event_name"],
                            block_number=block,
                            block_hash=evt["block_hash"],
                            tx_hash=evt["tx_hash"],
                            log_index=evt["log_index"],
                            args_json=evt["args"],
                        )
                    )
                    if not inserted:
                        raise IndexerRecoveryRequired("Unexpected duplicate ledger key.")
                    if abi_name in services:
                        await services[abi_name].apply_event(addr, evt)
                    count += 1

                if _hash_key(await contracts.get_block_hash(to_block)) != end_hash:
                    raise ServiceUnavailableError("Batch end hash changed.", code="indexer-chain-changed")
                if checkpoint is not None and _hash_key(await contracts.get_block_hash(checkpoint)) != previous_hash:
                    raise ServiceUnavailableError("Checkpoint changed during batch.", code="indexer-chain-changed")
                await active_repo.upsert_cursor(
                    IndexerCursor(
                        contract_address=addr,
                        chain_id=settings.chain_id,
                        last_block=to_block,
                        last_block_hash="0x" + end_hash,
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
