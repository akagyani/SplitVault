"""Shared pytest fixtures for async SQLite DB and FastAPI test client."""

from collections.abc import AsyncIterator

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import Settings
from app.db.base import Base


@pytest.fixture
def test_settings() -> Settings:
    return Settings(
        _env_file=None,
        environment="local",
        cors_origins="http://localhost:3000",
        database_url="sqlite+aiosqlite:///:memory:",
        chain_id=84532,
        privy_app_id="cm_test_app_id",
        privy_app_secret="test_privy_secret",
        demo_usdc_address="0x1111111111111111111111111111111111111111",
        group_pool_address="0x2222222222222222222222222222222222222222",
        reversible_transfer_address="0x3333333333333333333333333333333333333333",
        recurring_allowance_address="0x4444444444444444444444444444444444444444",
        internal_service_key="test_internal_service_key",
    )


@pytest.fixture
async def db_session() -> AsyncIterator[AsyncSession]:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", future=True)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    async with factory() as session:
        yield session

    await engine.dispose()
