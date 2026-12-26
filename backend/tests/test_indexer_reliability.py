"""Real database transaction and simulated-RPC regressions."""

import asyncio
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy import func, select

from app.core.exceptions import ServiceUnavailableError
from app.models.operations import IndexedEvent, IndexerCursor, MerchantChargeJob, TxReceipt
from app.models.vault import Pool, PoolContribution, Transfer
from app.repositories.vault_repo import VaultRepository
from app.services.blockchain.contracts import ContractReadService
from app.workers.indexer import IndexerRecoveryRequired, index_once
from app.workers.indexer_rebuild import rebuild_plan

HASH_A = "0x" + "a" * 64
HASH_B = "0x" + "b" * 64
ALICE = "0x" + "1" * 40
BOB = "0x" + "2" * 40


def settings_for_pool(base):
    return base.model_copy(update={
        "demo_usdc_address": None, "reversible_transfer_address": None,
        "recurring_allowance_address": None, "indexer_confirmations": 0,
        "indexer_start_block": 10, "indexer_batch_blocks": 100,
    })


def pool_created(block=10, pool_id=1, index=0):
    return {
        "event_name": "PoolCreated", "block_number": block, "block_hash": HASH_A,
        "tx_hash": "0x" + f"{block * 100 + index:064x}", "log_index": index,
        "args": {"poolId": pool_id, "creator": ALICE, "vendor": BOB, "title": "Dinner",
                 "targetAmount": 100, "deadline": 100, "expectedParticipants": 2},
    }


def contributed(block=11, pool_id=1, index=1):
    return {
        "event_name": "Contributed", "block_number": block, "block_hash": HASH_A,
        "tx_hash": "0x" + f"{block * 100 + index:064x}", "log_index": index,
        "args": {"poolId": pool_id, "contributor": ALICE, "amount": 20,
                 "contributorTotal": 20, "totalDeposited": 20, "participantCount": 1},
    }


def rpc(events, head=11):
    c = MagicMock()
    c.get_latest_block = AsyncMock(return_value=(head, HASH_A))
    c.get_block_hash = AsyncMock(return_value=HASH_A)
    c.get_contract_events = AsyncMock(return_value=events)
    return c


async def count(session, model):
    return (await session.execute(select(func.count()).select_from(model))).scalar_one()


async def test_partial_batch_rolls_back_all_writes_and_retries(db_session, test_settings):
    cfg = settings_for_pool(test_settings)
    repo = VaultRepository(db_session)
    c = rpc([pool_created(), contributed(pool_id=99)])
    with pytest.raises(ValueError, match="creation event is missing"):
        await index_once(cfg, c, repo=repo)
    assert await count(db_session, IndexedEvent) == 0
    assert await count(db_session, Pool) == 0
    assert await count(db_session, PoolContribution) == 0
    assert await count(db_session, IndexerCursor) == 0

    # Retry unordered results including a harmless exact duplicate.
    event = contributed()
    c.get_contract_events.return_value = [event, pool_created(), event]
    assert await index_once(cfg, c, repo=repo) == {"GroupPoolEscrow": 2}
    assert await count(db_session, IndexedEvent) == 2
    assert (await db_session.get(Pool, 1)).total_deposited == Decimal(20)
    assert (await repo.get_cursor(cfg.group_pool_address)).last_block == 11
    assert await index_once(cfg, c, repo=repo) == {"GroupPoolEscrow": 0}


async def test_failed_next_batch_preserves_previous_checkpoint(db_session, test_settings):
    cfg = settings_for_pool(test_settings)
    repo = VaultRepository(db_session)
    await index_once(cfg, rpc([pool_created()], head=10), repo=repo)
    c = rpc([contributed(), contributed(pool_id=99, index=2)])
    with pytest.raises(ValueError):
        await index_once(cfg, c, repo=repo)
    assert await count(db_session, IndexedEvent) == 1
    assert await count(db_session, PoolContribution) == 0
    assert (await db_session.get(Pool, 1)).total_deposited == Decimal(0)
    assert (await repo.get_cursor(cfg.group_pool_address)).last_block == 10


@pytest.mark.parametrize("events", [
    [pool_created(block=9)],
    [pool_created(index=0), pool_created(pool_id=2, index=0)],
    [dict(pool_created(), block_hash=HASH_B)],
])
async def test_invalid_rpc_batch_cannot_advance_cursor(db_session, test_settings, events):
    cfg = settings_for_pool(test_settings)
    with pytest.raises((ValueError, ServiceUnavailableError)):
        await index_once(cfg, rpc(events), repo=VaultRepository(db_session))
    assert await count(db_session, IndexedEvent) == 0
    assert await count(db_session, IndexerCursor) == 0


async def test_chain_changes_before_commit_roll_back_projection(db_session, test_settings):
    cfg = settings_for_pool(test_settings)
    c = rpc([pool_created()], head=10)
    c.get_block_hash.side_effect = [HASH_A, HASH_B]
    with pytest.raises(ServiceUnavailableError, match="Batch end hash changed"):
        await index_once(cfg, c, repo=VaultRepository(db_session))
    assert await count(db_session, Pool) == 0
    assert await count(db_session, IndexedEvent) == 0
    assert await count(db_session, IndexerCursor) == 0


async def test_legacy_marker_without_checkpoint_is_not_silently_skipped(db_session, test_settings):
    cfg = settings_for_pool(test_settings)
    event = pool_created()
    db_session.add(IndexedEvent(
        chain_id=cfg.chain_id, contract_address=cfg.group_pool_address,
        event_name=event["event_name"], block_number=10, block_hash=HASH_A,
        tx_hash=event["tx_hash"], log_index=0, args_json=event["args"],
    ))
    await db_session.commit()
    with pytest.raises(IndexerRecoveryRequired, match="Legacy uncheckpointed"):
        await index_once(cfg, rpc([event]), repo=VaultRepository(db_session))
    assert await count(db_session, IndexedEvent) == 1
    assert await count(db_session, Pool) == 0
    assert await count(db_session, IndexerCursor) == 0


async def test_reorg_recovery_plan_and_scoped_reset_preserve_operational_data(db_session, test_settings):
    cfg = settings_for_pool(test_settings)
    repo = VaultRepository(db_session)
    await index_once(cfg, rpc([pool_created(), contributed()]), repo=repo)
    db_session.add_all([
        Transfer(id=7, chain_id=cfg.chain_id, contract_address=ALICE, sender_address=ALICE,
                 recipient_address=BOB, amount=Decimal(2), note="", created_at_unix=1,
                 unlock_time_unix=2, initiated_tx_hash=HASH_A, created_block=1),
        TxReceipt(wallet_address=ALICE, kind="pool", ref_id="1", event="created",
                  title="Saved", summary="Saved", status_label="Done", tone="success", at_unix=1),
        MerchantChargeJob(mandate_id=1, amount=Decimal(2), status="CONFIRMED"),
    ])
    await db_session.commit()

    c = rpc([], head=12)
    c.get_block_hash.return_value = HASH_B
    with pytest.raises(IndexerRecoveryRequired, match="Checkpoint changed"):
        await index_once(cfg, c, repo=repo)
    assert await count(db_session, IndexedEvent) == 2
    assert (await db_session.get(Pool, 1)).total_deposited == Decimal(20)
    assert (await repo.get_cursor(cfg.group_pool_address)).last_block == 11

    plan = await rebuild_plan(repo, cfg, "GroupPoolEscrow")
    assert not plan["applied"]
    assert plan["rows"] == {"pools": 1, "pool_contributions": 1, "indexed_events": 2, "indexer_cursors": 1}
    assert await count(db_session, Pool) == 1
    with pytest.raises(ValueError, match="address"):
        await rebuild_plan(repo, cfg, "GroupPoolEscrow", apply=True, expected_address=ALICE, expected_start_block=10)

    result = await rebuild_plan(repo, cfg, "GroupPoolEscrow", apply=True,
                                expected_address=cfg.group_pool_address, expected_start_block=10)
    assert result["applied"]
    for model in (Pool, PoolContribution, IndexedEvent, IndexerCursor):
        assert await count(db_session, model) == 0
    for model in (Transfer, TxReceipt, MerchantChargeJob):
        assert await count(db_session, model) == 1

    # Rebuild on the newly canonical history without the orphaned contribution.
    c.get_contract_events.return_value = [dict(pool_created(pool_id=2), block_hash=HASH_B)]
    assert await index_once(cfg, c, repo=repo) == {"GroupPoolEscrow": 1}
    assert await db_session.get(Pool, 1) is None
    assert await db_session.get(Pool, 2) is not None


async def test_reset_refuses_unsettled_jobs_and_production(db_session, test_settings):
    cfg = settings_for_pool(test_settings)
    repo = VaultRepository(db_session)
    await index_once(cfg, rpc([pool_created()]), repo=repo)
    db_session.add(MerchantChargeJob(mandate_id=1, amount=Decimal(2), status="SUBMITTED"))
    await db_session.commit()
    kwargs = {"apply": True, "expected_address": cfg.group_pool_address, "expected_start_block": 10}
    with pytest.raises(ValueError, match="Reconcile unresolved"):
        await rebuild_plan(repo, cfg, "GroupPoolEscrow", **kwargs)
    with pytest.raises(ValueError, match="non-production"):
        await rebuild_plan(repo, cfg.model_copy(update={"environment": "production"}), "GroupPoolEscrow", **kwargs)
    assert await count(db_session, Pool) == 1
    assert await count(db_session, MerchantChargeJob) == 1


async def test_rpc_decode_failure_not_silently_dropped(test_settings):
    w3 = MagicMock()
    w3.to_checksum_address = lambda address: address
    w3.eth.get_logs = AsyncMock(return_value=[{"address": test_settings.group_pool_address}])
    contract = w3.eth.contract.return_value
    for event_name in ("PoolCreated", "PoolCancelled", "PoolSettled", "Contributed", "RefundClaimed"):
        getattr(contract.events, event_name).return_value.process_log.side_effect = ValueError("bad log")

    async def execute(fn):
        return await fn(w3)

    provider = MagicMock()
    provider.execute = AsyncMock(side_effect=execute)
    svc = ContractReadService(provider, test_settings)
    with pytest.raises(ServiceUnavailableError) as exc:
        await svc.get_contract_events("GroupPoolEscrow", test_settings.group_pool_address, 10, 11)
    assert exc.value.code == "indexer-decode-error"

async def test_cancelled_batch_rolls_back(db_session, test_settings, monkeypatch):
    cfg = settings_for_pool(test_settings)
    from app.workers import indexer

    monkeypatch.setattr(indexer.PoolService, "apply_event", AsyncMock(side_effect=asyncio.CancelledError))
    with pytest.raises(asyncio.CancelledError):
        await index_once(cfg, rpc([pool_created()]), repo=VaultRepository(db_session))
    assert await count(db_session, IndexedEvent) == 0
    assert await count(db_session, Pool) == 0
    assert await count(db_session, IndexerCursor) == 0


async def test_postgres_advisory_lock_contention_refuses_batch():
    session = MagicMock()
    session.get_bind.return_value.dialect.name = "postgresql"
    session.new = session.dirty = session.deleted = []
    result = MagicMock()
    result.scalar_one.return_value = False
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()
    session.rollback = AsyncMock()
    repo = VaultRepository(session)
    with pytest.raises(RuntimeError, match="Another indexer"):
        async with repo.indexer_transaction():
            pytest.fail("Transaction entered without lock")
    assert "pg_try_advisory_xact_lock" in str(session.execute.call_args.args[0])
    session.commit.assert_not_awaited()
    session.rollback.assert_awaited_once()
    assert not repo._indexing


async def test_reset_refuses_cross_contract_child(db_session, test_settings):
    cfg = settings_for_pool(test_settings)
    repo = VaultRepository(db_session)
    await index_once(cfg, rpc([pool_created(), contributed()]), repo=repo)
    child = (await db_session.execute(select(PoolContribution))).scalar_one()
    child.contract_address = ALICE
    await db_session.commit()
    with pytest.raises(ValueError, match="Mismatched projection child"):
        await rebuild_plan(repo, cfg, "GroupPoolEscrow", apply=True,
                           expected_address=cfg.group_pool_address, expected_start_block=10)
    assert await count(db_session, Pool) == 1
    assert await count(db_session, PoolContribution) == 1
    assert await count(db_session, IndexedEvent) == 2
