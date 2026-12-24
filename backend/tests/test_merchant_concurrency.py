"""Atomic reservation and rate-limit regressions using independent DB sessions."""

import asyncio
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.base import Base
from app.models.operations import MerchantChargeJob, RateLimit
from app.repositories.vault_repo import VaultRepository


@pytest.fixture
async def session_factory(tmp_path: Path):
    # File-backed SQLite is required here so sessions use independent connections.
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'concurrency.db'}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    try:
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()


async def test_concurrent_reservation_accepts_only_one_job(session_factory) -> None:
    async def reserve():
        async with session_factory() as session:
            job = await VaultRepository(session).reserve_merchant_job(mandate_id=7, amount=Decimal(10))
            return job is not None

    assert sum(await asyncio.gather(*(reserve() for _ in range(6)))) == 1
    async with session_factory() as session:
        jobs = (await session.execute(select(MerchantChargeJob))).scalars().all()
        assert len(jobs) == 1 and jobs[0].status == "PENDING"


async def test_old_unresolved_job_remains_reserved_and_terminal_job_releases(session_factory) -> None:
    async with session_factory() as session:
        job = MerchantChargeJob(
            mandate_id=7,
            amount=Decimal(10),
            status="SUBMITTED",
            created_at=datetime.now(timezone.utc) - timedelta(days=1),
        )
        session.add(job)
        await session.commit()
        job_id = job.id

    async with session_factory() as session:
        repo = VaultRepository(session)
        assert await repo.has_inflight_merchant_job(7)
        assert await repo.reserve_merchant_job(mandate_id=7, amount=Decimal(10)) is None
        # Different mandates have independent reservations.
        assert await repo.reserve_merchant_job(mandate_id=8, amount=Decimal(10)) is not None
        # A known terminal outcome releases the first mandate.
        await repo.update_merchant_job(job_id, status="CONFIRMED")
        assert await repo.reserve_merchant_job(mandate_id=7, amount=Decimal(10)) is not None


async def test_concurrent_rate_limit_cannot_exceed_budget(session_factory) -> None:
    async def hit():
        async with session_factory() as session:
            return await VaultRepository(session).check_and_increment_rate_limit(
                "merchant:test", max_hits=3, window_seconds=60
            )

    assert sum(await asyncio.gather(*(hit() for _ in range(10)))) == 3
    async with session_factory() as session:
        row = await session.get(RateLimit, "merchant:test")
        assert row is not None and row.hit_count == 3


async def test_rate_limit_resets_after_expiry(session_factory) -> None:
    async with session_factory() as session:
        session.add(
            RateLimit(
                key="expired",
                window_start=datetime.now(timezone.utc) - timedelta(seconds=120),
                hit_count=100,
            )
        )
        await session.commit()

    async with session_factory() as session:
        repo = VaultRepository(session)
        assert await repo.check_and_increment_rate_limit("expired", max_hits=1, window_seconds=60)
        assert not await repo.check_and_increment_rate_limit("expired", max_hits=1, window_seconds=60)
        row = await session.get(RateLimit, "expired")
        assert row is not None and row.hit_count == 1
