"""Query-count, result parity and migration tests for hot-path reads."""

from datetime import datetime, timezone
from decimal import Decimal, localcontext
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.pool import NullPool

from app.core.config import get_settings
from app.models.operations import TxReceipt
from app.models.vault import Pool, PoolContribution
from app.repositories.identity_repo import IdentityRepository
from app.repositories.vault_repo import VaultRepository


def wallet(number: int) -> str:
    return f"0x{number:040x}"


@pytest.mark.parametrize("count", [1, 12, 505])
async def test_wallet_sync_selects_scale_by_batch_not_wallet(db_session: AsyncSession, count: int) -> None:
    repo = IdentityRepository(db_session)
    wallets = [(wallet(i), "external") for i in range(1, count + 1)]
    selects: list[str] = []

    def count_select(_conn, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            selects.append(statement)

    engine = db_session.bind.sync_engine
    event.listen(engine, "before_cursor_execute", count_select)
    try:
        user = await repo.upsert_user_with_wallets("did:privy:batch", None, wallets)
        assert len(user.wallets) == count
        assert [w.address for w in user.wallets if w.is_primary] == [wallet(1)]
        # One user+wallet query, one lookup per 500 missing addresses, one
        # freshly loaded user+wallet result after commit.
        assert len(selects) == 2 + (count + 499) // 500

        selects.clear()
        updated = await repo.upsert_user_with_wallets("did:privy:batch", None, wallets)
        assert updated.id == user.id
        assert len(updated.wallets) == count
        assert len(selects) == 2
    finally:
        event.remove(engine, "before_cursor_execute", count_select)


async def test_wallet_batch_preserves_reassignment_and_primary_order(db_session: AsyncSession) -> None:
    repo = IdentityRepository(db_session)
    first = await repo.upsert_user_with_wallets(
        "did:privy:first", None, [(wallet(10), "external"), (wallet(11), "external")]
    )
    second = await repo.upsert_user_with_wallets(
        "did:privy:second", "second@example.test",
        [(wallet(11), "embedded_eoa"), (wallet(12), "external"), ("0x" + wallet(11)[2:].upper(), "external")],
    )
    assert second.id != first.id
    assert second.email == "second@example.test"
    by_addr = {w.address: w for w in second.wallets}
    assert set(by_addr) == {wallet(11), wallet(12)}
    assert by_addr[wallet(11)].wallet_type == "embedded_eoa"
    assert by_addr[wallet(11)].is_primary
    assert not by_addr[wallet(12)].is_primary
    refreshed = await repo.get_user_by_did("did:privy:first")
    assert [w.address for w in refreshed.wallets] == [wallet(10)]


async def test_pool_projection_filters_wallets_and_preserves_cursor(db_session: AsyncSession) -> None:
    repo = VaultRepository(db_session)
    contract = wallet(100)
    for pool_id in (1, 2, 3):
        db_session.add(Pool(
            id=pool_id, chain_id=84532, contract_address=contract,
            creator_address=wallet(1), vendor_address=wallet(2),
            title=f"Pool {pool_id}", target_amount=Decimal(100), deadline_unix=1,
            expected_participants=3, created_tx_hash="0x" + "a" * 64, created_block=1,
        ))
    await db_session.flush()
    for pool_id, addr, amount in (
        (1, wallet(1), 10), (2, wallet(1), 20), (2, wallet(2), 30),
        (2, wallet(3), 90), (3, wallet(1), 40),
    ):
        db_session.add(PoolContribution(
            pool_id=pool_id, contributor_address=addr, chain_id=84532, contract_address=contract,
            amount=Decimal(amount), last_tx_hash="0x" + "a" * 64,
        ))
    await db_session.commit()

    pools, totals = await repo.list_pools(limit=1, cursor=3, wallet_addresses=[wallet(1), wallet(2), wallet(1)])
    assert [pool.id for pool in pools] == [2]
    assert totals == {2: Decimal(50)}
    pools, totals = await repo.list_pools(limit=2)
    assert [pool.id for pool in pools] == [3, 2]
    assert not totals


async def test_pool_projection_preserves_large_integer_amounts() -> None:
    # SQLite NUMERIC affinity cannot represent arbitrary uint256 values.
    # Exercise the Python projection with exact Decimal rows, as delivered
    # by PostgreSQL NUMERIC, without pretending SQLite stores them exactly.
    session = AsyncMock()
    pool_result = MagicMock()
    pool_result.scalars.return_value.all.return_value = [MagicMock(id=7)]
    maximum = 2**256 - 1
    session.execute.side_effect = [pool_result, [(7, Decimal(maximum - 1)), (7, Decimal(1))]]
    with localcontext() as ctx:
        ctx.prec = 28
        _, totals = await VaultRepository(session).list_pools(wallet_addresses=[wallet(1), wallet(2)])
    assert totals[7] == Decimal(maximum)
    projection = session.execute.await_args_list[1].args[0]
    assert list(projection.selected_columns.keys()) == ["pool_id", "amount"]


async def test_receipt_order_is_stable_and_wallet_scoped(db_session: AsyncSession) -> None:
    repo = VaultRepository(db_session)
    time = datetime(2026, 1, 1, tzinfo=timezone.utc)
    db_session.add_all([
        TxReceipt(
            id=f"receipt-{row_id}", wallet_address=addr, kind="pool", ref_id=str(row_id),
            event="created", title="Test", summary="Test", status_label="Done", tone="success",
            at_unix=at, created_at=time.replace(second=second),
        )
        for row_id, addr, at, second in (
            (1, wallet(1), 10, 3), (2, wallet(1), 10, 3),
            (3, wallet(1), 10, 2), (4, wallet(2), 11, 0), (5, wallet(3), 12, 0),
            (6, wallet(1), 9, 4),
        )
    ])
    await db_session.commit()

    assert [r.id for r in await repo.list_receipts([wallet(1)], limit=2)] == ["receipt-2", "receipt-1"]
    assert [r.id for r in await repo.list_receipts([wallet(1), wallet(2)])] == [
        "receipt-4", "receipt-2", "receipt-1", "receipt-3", "receipt-6",
    ]
    assert await repo.list_receipts([]) == []


def test_receipt_index_migration_preserves_rows_and_removes_single_wallet_sort(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = tmp_path / "receipt_index.db"
    async_url = f"sqlite+aiosqlite:///{db}"
    monkeypatch.setenv("DATABASE_URL", async_url)
    monkeypatch.setenv("DATABASE_DIRECT_URL", async_url)
    get_settings.cache_clear()
    # Alembic applies DDL through a separate connection. Do not reuse a
    # SQLite connection with a cached EXPLAIN statement from before the DDL.
    engine = create_engine(f"sqlite:///{db}", poolclass=NullPool)
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.set_main_option("sqlalchemy.url", async_url)
    query = """EXPLAIN QUERY PLAN SELECT * FROM tx_receipts
        WHERE wallet_address = :wallet
        ORDER BY at_unix DESC, created_at DESC, id DESC LIMIT 100"""

    def plan() -> str:
        with engine.connect() as conn:
            return " ".join(str(row[-1]) for row in conn.execute(text(query), {"wallet": wallet(1)}))

    def check_data() -> None:
        with engine.connect() as conn:
            assert conn.execute(text("SELECT count(*) FROM tx_receipts")).scalar_one() == 500
            assert conn.execute(text("SELECT title FROM tx_receipts WHERE id = 'receipt-1'")).scalar_one() == "Test"

    try:
        command.upgrade(cfg, "0003_merchant_signer_safety")
        rows = [
            {"id": f"receipt-{i}", "wallet": wallet(i % 5 + 1), "ref_id": str(i), "at": i // 20}
            for i in range(500)
        ]
        with engine.begin() as conn:
            conn.execute(text("""
                INSERT INTO tx_receipts
                (id, wallet_address, kind, ref_id, event, title, summary, direction, status_label,
                 tone, at_unix, at_label, tx_hash, details_json, created_at)
                VALUES (:id, :wallet, 'pool', :ref_id, 'created', 'Test', 'Test',
                 'none', 'Done', 'success', :at, 'Date', '', '[]', CURRENT_TIMESTAMP)
                """), rows)
        before = plan()
        assert "TEMP B-TREE" in before.upper()

        command.upgrade(cfg, "head")
        indexes = {i["name"]: i for i in inspect(engine).get_indexes("tx_receipts")}
        assert "idx_receipts_wallet_at" not in indexes
        assert indexes["idx_receipts_wallet_order"]["column_names"] == [
            "wallet_address", "at_unix", "created_at", "id",
        ]
        after = plan()
        assert "idx_receipts_wallet_order" in after
        assert "TEMP B-TREE" not in after.upper()
        check_data()

        command.downgrade(cfg, "0003_merchant_signer_safety")
        assert "idx_receipts_wallet_at" in {i["name"] for i in inspect(engine).get_indexes("tx_receipts")}
        check_data()
        command.upgrade(cfg, "head")
        check_data()
    finally:
        engine.dispose()
        get_settings.cache_clear()


async def test_sync_wallets_without_unused_orm_reload(db_session: AsyncSession) -> None:
    repo = IdentityRepository(db_session)
    did = "did:privy:sync-only"
    await repo.upsert_user_with_wallets(did, None, [(wallet(1), "external")])
    selects = []

    def count_select(_conn, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            selects.append(statement)

    engine = db_session.bind.sync_engine
    event.listen(engine, "before_cursor_execute", count_select)
    try:
        await repo.sync_user_with_wallets(did, None, [(wallet(1), "external")])
        assert len(selects) == 1
        # A changed wallet set must still persist and commit.
        selects.clear()
        await repo.sync_user_with_wallets(did, "sync@example.test", [(wallet(2), "embedded_eoa"), (wallet(1), "external")])
        assert len(selects) == 2
        assert not db_session.in_transaction()
    finally:
        event.remove(engine, "before_cursor_execute", count_select)

    refreshed = await repo.get_user_by_did(did)
    assert refreshed.email == "sync@example.test"
    assert {w.address: w.is_primary for w in refreshed.wallets} == {wallet(1): False, wallet(2): True}
