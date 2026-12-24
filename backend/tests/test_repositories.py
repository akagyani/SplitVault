"""Database repository and Alembic migration tests."""

from decimal import Decimal
from pathlib import Path

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictError
from app.models.operations import TxReceipt
from app.models.vault import Mandate, Pool, PoolContribution, Transfer
from app.repositories.identity_repo import IdentityRepository
from app.repositories.vault_repo import VaultRepository


def test_alembic_upgrade_from_empty_database(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_file = tmp_path / "alembic_test.db"
    sync_url = f"sqlite:///{db_file}"
    async_url = f"sqlite+aiosqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", async_url)
    monkeypatch.setenv("DATABASE_DIRECT_URL", async_url)

    # Clear cached settings so monkeypatched env takes effect
    from app.core.config import get_settings

    get_settings.cache_clear()

    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.set_main_option("sqlalchemy.url", async_url)
    command.upgrade(cfg, "head")

    engine = create_engine(sync_url)
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    indexes = inspector.get_indexes("merchant_charge_jobs")
    assert any(i["name"] == "uq_merchant_charge_job_inflight" and i["unique"] for i in indexes)
    assert any(i["name"] == "uq_merchant_charge_signer_inflight" and i["unique"] for i in indexes)
    assert {"signer_address", "signer_nonce"}.issubset(
        {column["name"] for column in inspector.get_columns("merchant_charge_jobs")}
    )
    engine.dispose()
    get_settings.cache_clear()

    assert {
        "users",
        "wallets",
        "pools",
        "pool_contributions",
        "transfers",
        "mandates",
        "mandate_charges",
        "tx_receipts",
        "indexer_cursors",
        "indexed_events",
        "idempotency_keys",
        "rate_limits",
        "merchant_charge_jobs",
    }.issubset(tables)


def test_signer_migration_refuses_unresolved_legacy_jobs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_file = tmp_path / "legacy_jobs.db"
    sync_url = f"sqlite:///{db_file}"
    async_url = f"sqlite+aiosqlite:///{db_file}"
    monkeypatch.setenv("DATABASE_URL", async_url)
    monkeypatch.setenv("DATABASE_DIRECT_URL", async_url)
    from app.core.config import get_settings

    get_settings.cache_clear()
    engine = create_engine(sync_url)
    try:
        cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
        cfg.set_main_option("sqlalchemy.url", async_url)
        command.upgrade(cfg, "0002_atomic_merchant_jobs")
        with engine.begin() as conn:
            conn.execute(text(
                "INSERT INTO merchant_charge_jobs (id, mandate_id, amount, status, created_at) "
                "VALUES ('legacy-job', 1, 10, 'PENDING', CURRENT_TIMESTAMP)"
            ))
        with pytest.raises(RuntimeError, match="Unresolved merchant jobs exist"):
            command.upgrade(cfg, "head")
        with engine.connect() as conn:
            assert conn.execute(text(
                "SELECT status FROM merchant_charge_jobs WHERE id = 'legacy-job'"
            )).scalar_one() == "PENDING"
    finally:
        engine.dispose()
        get_settings.cache_clear()


async def test_identity_repo_supports_multiple_wallets(db_session: AsyncSession) -> None:
    repo = IdentityRepository(db_session)
    user = await repo.upsert_user_with_wallets(
        "did:privy:multi",
        "multi@splitvault.app",
        [
            ("0x1111111111111111111111111111111111111111", "smart_wallet"),
            ("0x2222222222222222222222222222222222222222", "embedded_eoa"),
        ],
    )
    assert len(user.wallets) == 2
    assert any(w.is_primary for w in user.wallets)


async def test_vault_repo_pools_transfers_mandates_and_receipts(db_session: AsyncSession) -> None:
    repo = VaultRepository(db_session)
    alice = "0x1111111111111111111111111111111111111111"
    bob = "0x2222222222222222222222222222222222222222"
    tx = "0x" + "a" * 64

    await repo.upsert_pool(
        Pool(
            id=1,
            chain_id=84532,
            contract_address="0x9999999999999999999999999999999999999999",
            creator_address=alice,
            vendor_address=bob,
            title="Trip",
            target_amount=Decimal(100_000_000),
            total_deposited=Decimal(50_000_000),
            total_refunded=Decimal(0),
            deadline_unix=1800000000,
            expected_participants=2,
            participant_count=1,
            settled=False,
            cancelled=False,
            created_tx_hash=tx,
            created_block=100,
        )
    )
    await repo.upsert_contribution(
        PoolContribution(
            pool_id=1,
            contributor_address=alice,
            chain_id=84532,
            contract_address="0x9999999999999999999999999999999999999999",
            amount=Decimal(50_000_000),
            refunded_amount=Decimal(0),
            last_tx_hash=tx,
        )
    )
    pools, contribs = await repo.list_pools(wallet_addresses=[alice])
    assert len(pools) == 1
    assert contribs[1] == Decimal(50_000_000)

    await repo.upsert_transfer(
        Transfer(
            id=10,
            chain_id=84532,
            contract_address="0x8888888888888888888888888888888888888888",
            sender_address=alice,
            recipient_address=bob,
            amount=Decimal(25_000_000),
            note="Lunch",
            created_at_unix=1700000000,
            unlock_time_unix=1700000600,
            status=0,
            initiated_tx_hash=tx,
            created_block=101,
        )
    )
    assert len(await repo.list_transfers_for_wallets([bob], role="recipient")) == 1

    await repo.upsert_mandate(
        Mandate(
            id=5,
            chain_id=84532,
            contract_address="0x7777777777777777777777777777777777777777",
            payer_address=alice,
            payee_address=bob,
            label="Gym",
            max_amount_per_period=Decimal(15_000_000),
            period_seconds=2592000,
            last_charged_at_unix=0,
            next_charge_at_unix=0,
            total_charged=Decimal(0),
            active=True,
            created_tx_hash=tx,
            created_block=102,
        )
    )
    assert len(await repo.list_mandates_for_wallets([alice], active=True)) == 1

    r1 = TxReceipt(
        wallet_address=alice,
        kind="pool",
        ref_id="1",
        event="contributed",
        title="Trip",
        summary="Paid $50",
        amount=Decimal(50_000_000),
        direction="out",
        status_label="Paid",
        tone="success",
        at_unix=1700000000,
        at_label="Your payment",
        tx_hash=tx,
        details_json=[],
    )
    _, dedup1 = await repo.create_receipt(r1)
    assert dedup1 is False

    r2 = TxReceipt(
        wallet_address=alice,
        kind="pool",
        ref_id="1",
        event="contributed",
        title="Trip",
        summary="Paid $50",
        amount=Decimal(50_000_000),
        direction="out",
        status_label="Paid",
        tone="success",
        at_unix=1700000000,
        at_label="Your payment",
        tx_hash=tx,
        details_json=[],
    )
    _, dedup2 = await repo.create_receipt(r2)
    assert dedup2 is True


async def test_rate_limit_and_idempotency(db_session: AsyncSession) -> None:
    repo = VaultRepository(db_session)
    assert await repo.check_and_increment_rate_limit("k1", max_hits=2, window_seconds=60) is True
    assert await repo.check_and_increment_rate_limit("k1", max_hits=2, window_seconds=60) is True
    assert await repo.check_and_increment_rate_limit("k1", max_hits=2, window_seconds=60) is False

    await repo.save_idempotency("merchant:charge", "idem-1", "hash-a", 200, {"hash": "0x1"})
    cached = await repo.get_idempotency("merchant:charge", "idem-1")
    assert cached is not None
    assert cached.response_body == {"hash": "0x1"}
