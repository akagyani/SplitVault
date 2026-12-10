"""Blockchain service tests using mocked AsyncWeb3 RPC responses."""

from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core.config import Settings
from app.core.exceptions import ServiceUnavailableError
from app.services.blockchain.contracts import ContractReadService
from app.services.blockchain.provider import BlockchainProviderService


def _mock_w3(chain_id: int = 84532):
    w3 = MagicMock()
    w3.eth.chain_id = AsyncMock(return_value=chain_id)()
    # Make chain_id an awaitable property
    type(w3.eth).chain_id = property(lambda _self: AsyncMock(return_value=chain_id)())
    w3.to_checksum_address = lambda addr: addr
    return w3


async def test_provider_rejects_wrong_chain_id(test_settings: Settings) -> None:
    w3 = _mock_w3(chain_id=1)  # Ethereum mainnet instead of Base Sepolia
    provider = BlockchainProviderService(test_settings, web3_client=w3)
    with pytest.raises(ServiceUnavailableError) as exc_info:
        await provider.assert_chain_id()
    assert exc_info.value.code == "rpc-chain-mismatch"


async def test_contract_read_service_reads_and_verifies_receipt(test_settings: Settings) -> None:
    w3 = _mock_w3(chain_id=84532)

    contract_mock = MagicMock()
    contract_mock.functions.balanceOf.return_value.call = AsyncMock(return_value=100_000_000)
    contract_mock.functions.getPool.return_value.call = AsyncMock(
        return_value=(
            1,
            "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
            "Dinner",
            120_000_000,
            60_000_000,
            1800000000,
            3,
            2,
            False,
            False,
        )
    )
    contract_mock.functions.contributions.return_value.call = AsyncMock(return_value=30_000_000)
    contract_mock.functions.getTransfer.return_value.call = AsyncMock(
        return_value=(
            7,
            "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
            25_000_000,
            "Rent",
            1700000000,
            1700000600,
            0,
        )
    )
    contract_mock.functions.getMandate.return_value.call = AsyncMock(
        return_value=(
            3,
            "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
            "0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
            "Gym",
            15_000_000,
            2592000,
            0,
            0,
            True,
        )
    )
    w3.eth.contract.return_value = contract_mock
    w3.eth.get_transaction_receipt = AsyncMock(
        return_value={
            "status": 1,
            "logs": [{"address": test_settings.group_pool_address}],
        }
    )

    provider = BlockchainProviderService(test_settings, web3_client=w3)
    svc = ContractReadService(provider, test_settings)

    assert await svc.get_usdc_balance("0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA") == 100_000_000
    pool = await svc.get_pool(1)
    assert pool["title"] == "Dinner"
    assert pool["target_amount"] == 120_000_000
    assert await svc.get_user_contribution(1, "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA") == 30_000_000

    transfer = await svc.get_transfer(7)
    assert transfer["note"] == "Rent"
    mandate = await svc.get_mandate(3)
    assert mandate["label"] == "Gym"
    assert await svc.verify_splitvault_transaction("0x" + "1" * 64) is True
