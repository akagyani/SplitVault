"""Optional live Base Sepolia RPC integration tests (skipped unless configured)."""

import os

import pytest

from app.core.config import Settings
from app.services.blockchain.contracts import ContractReadService
from app.services.blockchain.provider import BlockchainProviderService

_ENABLED = os.getenv("BASE_SEPOLIA_INTEGRATION") == "1"


@pytest.mark.skipif(not _ENABLED, reason="Set BASE_SEPOLIA_INTEGRATION=1 to run live Base Sepolia RPC tests.")
async def test_live_base_sepolia_chain_id_and_block() -> None:
    settings = Settings()
    provider = BlockchainProviderService(settings)
    contracts = ContractReadService(provider, settings)

    chain_id = await provider.assert_chain_id()
    assert chain_id == 84532

    block_num, block_hash = await contracts.get_latest_block()
    assert block_num > 0
    assert block_hash.startswith("0x")
