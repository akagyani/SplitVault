"""Blockchain service tests using mocked AsyncWeb3 RPC responses."""

from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core.config import Settings
from app.core.exceptions import AppError, ServiceUnavailableError
from app.services.blockchain.contracts import ContractReadService, SignedMerchantCharge
from app.services.blockchain.provider import BlockchainProviderService


def _mock_w3(chain_id: int = 84532):
    w3 = MagicMock()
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


async def test_broadcast_retry_uses_identical_signed_bytes(test_settings: Settings, monkeypatch) -> None:
    from eth_account import Account

    monkeypatch.setattr("app.services.blockchain.provider.asyncio.sleep", AsyncMock())
    account = Account.create()
    w3 = _mock_w3()
    contract = MagicMock()
    fn = contract.functions.executeCharge.return_value
    fn.call = AsyncMock()
    fn.build_transaction = AsyncMock(return_value={
        "nonce": 7, "chainId": 84532, "gas": 100_000, "gasPrice": 1_000_000,
        "to": test_settings.recurring_allowance_address, "value": 0, "data": "0x",
    })
    w3.eth.contract.return_value = contract
    w3.eth.get_transaction_count = AsyncMock(return_value=7)
    svc = ContractReadService(BlockchainProviderService(test_settings, web3_client=w3), test_settings)

    prepared = await svc.prepare_merchant_charge(1, 10, account.key.hex())
    assert prepared.nonce == 7
    assert Account.recover_transaction(prepared.raw_transaction) == account.address
    w3.eth.send_raw_transaction = AsyncMock(
        side_effect=[TimeoutError("response lost"), bytes.fromhex(prepared.tx_hash[2:])]
    )
    await svc.broadcast_merchant_charge(prepared)
    assert w3.eth.get_transaction_count.await_count == 1
    assert fn.build_transaction.await_count == 1
    assert [c.args[0] for c in w3.eth.send_raw_transaction.await_args_list] == [
        prepared.raw_transaction, prepared.raw_transaction
    ]


async def test_wrong_chain_fallback_cannot_broadcast(test_settings: Settings, monkeypatch) -> None:
    monkeypatch.setattr("app.services.blockchain.provider.asyncio.sleep", AsyncMock())
    primary, fallback = _mock_w3(), _mock_w3(chain_id=1)
    primary.eth.send_raw_transaction = AsyncMock(side_effect=TimeoutError())
    fallback.eth.send_raw_transaction = AsyncMock()
    provider = BlockchainProviderService(test_settings, web3_client=primary)
    provider._fallback_w3 = fallback
    svc = ContractReadService(provider, test_settings)
    signed = SignedMerchantCharge("0x" + "a" * 64, 1, b"test-signed-bytes")

    with pytest.raises(ServiceUnavailableError) as error:
        await svc.broadcast_merchant_charge(signed)

    assert error.value.code == "rpc-chain-mismatch"
    fallback.eth.send_raw_transaction.assert_not_awaited()


@pytest.mark.parametrize("mismatch", [None, "mandateId", "amount", "payer", "payee", "address"])
async def test_merchant_confirmation_requires_matching_event(test_settings: Settings, mismatch) -> None:
    w3 = _mock_w3()
    contract = MagicMock()
    contract.address = test_settings.recurring_allowance_address
    w3.eth.contract.return_value = contract
    w3.eth.wait_for_transaction_receipt = AsyncMock(return_value={"status": 1, "blockNumber": 10})
    payer, payee = "0x" + "1" * 40, "0x" + "2" * 40
    event = {"address": contract.address, "args": {
        "mandateId": 1, "amount": 10, "payer": payer, "payee": payee, "chargedAt": 100,
    }}
    if mismatch in {"mandateId", "amount"}:
        event["args"][mismatch] = 99
    elif mismatch in {"payer", "payee"}:
        event["args"][mismatch] = "0x" + "9" * 40
    elif mismatch == "address":
        event["address"] = "0x" + "9" * 40
    contract.events.MandateCharged.return_value.process_receipt.return_value = [event]
    svc = ContractReadService(BlockchainProviderService(test_settings, web3_client=w3), test_settings)

    async def confirm():
        return await svc.wait_merchant_charge_confirmation(
            "0x" + "a" * 64, mandate_id=1, amount=10, payer=payer, payee=payee
        )

    if mismatch is None:
        assert (await confirm())["charged_at"] == 100
    else:
        with pytest.raises(AppError) as error:
            await confirm()
        assert error.value.code == "not-confirmed"


async def test_broadcast_hash_mismatch_is_not_success(test_settings: Settings) -> None:
    w3 = _mock_w3()
    w3.eth.send_raw_transaction = AsyncMock(return_value=bytes.fromhex("b" * 64))
    svc = ContractReadService(BlockchainProviderService(test_settings, web3_client=w3), test_settings)
    with pytest.raises(ServiceUnavailableError) as error:
        await svc.broadcast_merchant_charge(SignedMerchantCharge("0x" + "a" * 64, 1, b"test"))
    assert error.value.code == "tx-hash-mismatch"
