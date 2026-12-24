"""Tests for 4-contract event indexing, reorgs, and full merchant charge lifecycle."""

from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

from eth_account import Account
from pydantic import SecretStr
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.exceptions import AppError, ConflictError, ServiceUnavailableError
from app.models.operations import IndexedEvent, MerchantChargeJob
from app.models.vault import Mandate, Pool, Transfer
from app.repositories.vault_repo import VaultRepository
from app.services.blockchain.contracts import SignedMerchantCharge
from app.services.merchant.merchant_service import MerchantPaymentService
from app.workers.indexer import index_once


def _merchant_settings(base: Settings) -> tuple[Settings, str]:
    acct = Account.create()
    cfg = base.model_copy(update={"demo_merchant_private_key": SecretStr(acct.key.hex())})
    return cfg, acct.address.lower()


def _base_mandate(payer: str, payee: str, **overrides) -> dict:
    data = {
        "id": 1,
        "payer": payer,
        "payee": payee,
        "label": "FitClub Gym",
        "max_amount_per_period": 15_000_000,
        "period_seconds": 2592000,
        "last_charged_at": 0,
        "total_charged": 0,
        "active": True,
    }
    data.update(overrides)
    return data


async def test_authorized_merchant_charge_lifecycle_and_receipt(
    db_session: AsyncSession, test_settings: Settings
) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    payer = "0x1111111111111111111111111111111111111111"
    tx_hash = "0x" + "a" * 64

    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(return_value=_base_mandate(payer, merchant_addr))
    contracts.get_usdc_allowance = AsyncMock(return_value=100_000_000)
    contracts.get_usdc_balance = AsyncMock(return_value=100_000_000)
    contracts.prepare_merchant_charge = AsyncMock(return_value=SignedMerchantCharge(tx_hash, 1, b"test-signed-bytes"))
    contracts.broadcast_merchant_charge = AsyncMock()
    contracts.wait_merchant_charge_confirmation = AsyncMock(
        return_value={"tx_hash": tx_hash, "block_number": 500, "charged_at": 1700000100, "amount": 15_000_000}
    )

    repo = VaultRepository(db_session)
    svc = MerchantPaymentService(repo, contracts, cfg)
    status, body = await svc.execute_demo_charge(
        mandate_id=1, amount=15_000_000, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="user-1", idempotency_key="idem-ok"
    )
    assert status == 200
    assert body == {"hash": tx_hash}

    jobs = (await db_session.execute(select(MerchantChargeJob))).scalars().all()
    assert len(jobs) == 1
    assert jobs[0].status == "CONFIRMED"
    assert jobs[0].tx_hash == tx_hash

    receipts = await repo.list_receipts([payer])
    assert len(receipts) == 1
    assert receipts[0].tx_hash == tx_hash


async def test_unauthorized_merchant_rejected(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, _ = _merchant_settings(test_settings)
    other_payee = "0x9999999999999999999999999999999999999999"
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(return_value=_base_mandate("0x1111111111111111111111111111111111111111", other_payee))

    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)
    with pytest.raises(AppError) as exc:
        await svc.execute_demo_charge(mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="user-1")
    assert exc.value.code == "not-demo-merchant"


async def test_inactive_mandate_rejected(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(
        return_value=_base_mandate("0x1111111111111111111111111111111111111111", merchant_addr, active=False)
    )

    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)
    with pytest.raises(AppError) as exc:
        await svc.execute_demo_charge(mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="user-1")
    assert exc.value.code == "MandateNotActive"


async def test_period_restriction_rejected(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(
        return_value=_base_mandate(
            "0x1111111111111111111111111111111111111111",
            merchant_addr,
            last_charged_at=1700000000,
            period_seconds=3600,
        )
    )

    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)
    with pytest.raises(AppError) as exc:
        await svc.execute_demo_charge(mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="user-1", now_unix=1700001000)
    assert exc.value.code == "PeriodNotElapsed"


async def test_spending_cap_rejected(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(
        return_value=_base_mandate("0x1111111111111111111111111111111111111111", merchant_addr)
    )

    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)
    with pytest.raises(AppError) as exc:
        await svc.execute_demo_charge(mandate_id=1, amount=99_000_000, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="user-1")
    assert exc.value.code == "AmountExceedsMax"


async def test_replayed_request_uses_idempotency_cache(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    tx_hash = "0x" + "b" * 64
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(return_value=_base_mandate("0x1111111111111111111111111111111111111111", merchant_addr))
    contracts.get_usdc_allowance = AsyncMock(return_value=100_000_000)
    contracts.get_usdc_balance = AsyncMock(return_value=100_000_000)
    contracts.prepare_merchant_charge = AsyncMock(return_value=SignedMerchantCharge(tx_hash, 1, b"test-signed-bytes"))
    contracts.broadcast_merchant_charge = AsyncMock()
    contracts.wait_merchant_charge_confirmation = AsyncMock(
        return_value={"tx_hash": tx_hash, "block_number": 501, "charged_at": 1700000100, "amount": 15_000_000}
    )

    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)
    await svc.execute_demo_charge(mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="u1", idempotency_key="replay-1")
    status2, body2 = await svc.execute_demo_charge(
        mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="u1", idempotency_key="replay-1"
    )
    assert status2 == 200
    assert body2 == {"hash": tx_hash}
    assert contracts.broadcast_merchant_charge.await_count == 1


async def test_duplicate_inflight_transaction_rejected(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    db_session.add(MerchantChargeJob(mandate_id=1, amount=Decimal(15_000_000), status="SUBMITTED", signer_address=merchant_addr))
    await db_session.commit()

    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(return_value=_base_mandate("0x1111111111111111111111111111111111111111", merchant_addr))
    contracts.get_usdc_allowance = AsyncMock(return_value=100_000_000)
    contracts.get_usdc_balance = AsyncMock(return_value=100_000_000)

    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)
    with pytest.raises(ConflictError) as exc:
        await svc.execute_demo_charge(mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="u1")
    assert exc.value.code == "duplicate-transaction"


@pytest.mark.parametrize(
    ("error_code", "expected_status"),
    [("not-confirmed", "SUBMITTED"), ("tx-timeout", "SUBMITTED"), ("tx-reverted", "FAILED")],
)
async def test_rpc_outage_and_confirmation_error_preserves_correct_state(
    db_session: AsyncSession, test_settings: Settings, error_code: str, expected_status: str
) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(side_effect=ServiceUnavailableError("RPC down", code="rpc-unavailable"))

    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)
    with pytest.raises(ServiceUnavailableError):
        await svc.execute_demo_charge(mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="u1")

    # Uncertain confirmation keeps the reservation; only a known revert releases it.
    contracts.get_mandate = AsyncMock(return_value=_base_mandate("0x1111111111111111111111111111111111111111", merchant_addr))
    contracts.get_usdc_allowance = AsyncMock(return_value=100_000_000)
    contracts.get_usdc_balance = AsyncMock(return_value=100_000_000)
    contracts.prepare_merchant_charge = AsyncMock(
        return_value=SignedMerchantCharge("0x" + "d" * 64, 1, b"test-signed-bytes")
    )
    contracts.broadcast_merchant_charge = AsyncMock()
    contracts.wait_merchant_charge_confirmation = AsyncMock(
        side_effect=AppError("Confirmation error", code=error_code, status_code=502)
    )

    with pytest.raises(AppError) as exc:
        await svc.execute_demo_charge(mandate_id=1, amount=None, verified_wallets=["0x1111111111111111111111111111111111111111"], rate_limit_key="u1")
    assert exc.value.code == error_code
    jobs = (await db_session.execute(select(MerchantChargeJob))).scalars().all()
    assert jobs[-1].status == expected_status
    assert jobs[-1].error_code == error_code
    if expected_status == "SUBMITTED":
        with pytest.raises(ConflictError):
            await svc.execute_demo_charge(
                mandate_id=1,
                amount=None,
                verified_wallets=["0x1111111111111111111111111111111111111111"],
                rate_limit_key="u1",
            )
        assert contracts.broadcast_merchant_charge.await_count == 1


async def test_uncertain_submission_keeps_reservation(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    payer = "0x1111111111111111111111111111111111111111"
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(return_value=_base_mandate(payer, merchant_addr))
    contracts.get_usdc_allowance = AsyncMock(return_value=100_000_000)
    contracts.get_usdc_balance = AsyncMock(return_value=100_000_000)
    signed = SignedMerchantCharge("0x" + "e" * 64, 9, b"test-signed-bytes")
    contracts.prepare_merchant_charge = AsyncMock(return_value=signed)

    async def fail_after_possible_send(prepared):
        job = (await db_session.execute(select(MerchantChargeJob))).scalar_one()
        assert prepared == signed
        assert job.status == "SUBMITTED"
        assert job.tx_hash == signed.tx_hash
        assert job.signer_nonce == 9
        raise ServiceUnavailableError("RPC unavailable", code="rpc-unavailable")

    contracts.broadcast_merchant_charge = AsyncMock(side_effect=fail_after_possible_send)
    svc = MerchantPaymentService(VaultRepository(db_session), contracts, cfg)

    with pytest.raises(ServiceUnavailableError):
        await svc.execute_demo_charge(
            mandate_id=1, amount=None, verified_wallets=[payer], rate_limit_key="u1"
        )

    job = (await db_session.execute(select(MerchantChargeJob))).scalar_one()
    assert job.status == "SUBMITTED"
    assert job.tx_hash == signed.tx_hash
    assert job.signer_nonce == 9
    assert job.error_code == "rpc-unavailable"

    with pytest.raises(ConflictError):
        await svc.execute_demo_charge(
            mandate_id=1, amount=None, verified_wallets=[payer], rate_limit_key="u1"
        )
    assert contracts.broadcast_merchant_charge.await_count == 1


async def test_known_preparation_failure_releases_signer(db_session: AsyncSession, test_settings: Settings) -> None:
    cfg, merchant_addr = _merchant_settings(test_settings)
    payer = "0x1111111111111111111111111111111111111111"
    contracts = MagicMock()
    contracts.get_mandate = AsyncMock(return_value=_base_mandate(payer, merchant_addr))
    contracts.get_usdc_allowance = AsyncMock(return_value=100_000_000)
    contracts.get_usdc_balance = AsyncMock(return_value=100_000_000)
    contracts.prepare_merchant_charge = AsyncMock(
        side_effect=ServiceUnavailableError("RPC unavailable", code="rpc-unavailable")
    )
    contracts.broadcast_merchant_charge = AsyncMock()
    repo = VaultRepository(db_session)
    svc = MerchantPaymentService(repo, contracts, cfg)

    with pytest.raises(ServiceUnavailableError):
        await svc.execute_demo_charge(
            mandate_id=1, amount=None, verified_wallets=[payer], rate_limit_key="u1"
        )

    job = (await db_session.execute(select(MerchantChargeJob))).scalar_one()
    assert job.status == "FAILED"
    assert job.tx_hash is None
    contracts.broadcast_merchant_charge.assert_not_awaited()
    assert await repo.reserve_merchant_job(
        mandate_id=1, amount=Decimal(1), signer_address=merchant_addr
    ) is not None


async def test_event_indexer_indexes_all_4_contracts_and_deduplicates(
    db_session: AsyncSession, test_settings: Settings
) -> None:
    alice = "0x1111111111111111111111111111111111111111"
    bob = "0x2222222222222222222222222222222222222222"
    bhash = "0x" + "f" * 64

    async def _fake_events(abi_name: str, _addr: str, _from: int, _to: int):
        if abi_name == "DemoUSDC":
            return [
                {
                    "event_name": "FaucetClaimed",
                    "block_number": 100,
                    "block_hash": bhash,
                    "tx_hash": "0x" + "1" * 64,
                    "log_index": 0,
                    "args": {"account": alice, "amount": 100_000_000, "claimedAt": 1700000000, "nextClaimAt": 1700000060},
                }
            ]
        if abi_name == "GroupPoolEscrow":
            return [
                {
                    "event_name": "PoolCreated",
                    "block_number": 101,
                    "block_hash": bhash,
                    "tx_hash": "0x" + "2" * 64,
                    "log_index": 0,
                    "args": {
                        "poolId": 1,
                        "creator": alice,
                        "vendor": bob,
                        "title": "Pizza",
                        "targetAmount": 50_000_000,
                        "expectedParticipants": 2,
                        "deadline": 1800000000,
                    },
                }
            ]
        if abi_name == "ReversibleTransfer":
            return [
                {
                    "event_name": "TransferInitiated",
                    "block_number": 102,
                    "block_hash": bhash,
                    "tx_hash": "0x" + "3" * 64,
                    "log_index": 0,
                    "args": {
                        "transferId": 1,
                        "sender": alice,
                        "recipient": bob,
                        "amount": 25_000_000,
                        "note": "Test",
                        "createdAt": 1700000000,
                        "unlockTime": 1700000600,
                    },
                }
            ]
        if abi_name == "RecurringAllowance":
            return [
                {
                    "event_name": "MandateCreated",
                    "block_number": 103,
                    "block_hash": bhash,
                    "tx_hash": "0x" + "4" * 64,
                    "log_index": 0,
                    "args": {
                        "mandateId": 1,
                        "payer": alice,
                        "payee": bob,
                        "label": "Club",
                        "maxAmountPerPeriod": 10_000_000,
                        "periodSeconds": 86400,
                        "createdAt": 1700000000,
                    },
                }
            ]
        return []

    contracts = MagicMock()
    contracts.get_latest_block = AsyncMock(return_value=(110, bhash))
    contracts.get_block_hash = AsyncMock(return_value=bhash)
    contracts.get_contract_events = AsyncMock(side_effect=_fake_events)

    repo = VaultRepository(db_session)
    counts = await index_once(test_settings, contracts, repo=repo)
    assert counts == {
        "DemoUSDC": 1,
        "GroupPoolEscrow": 1,
        "ReversibleTransfer": 1,
        "RecurringAllowance": 1,
    }
    assert (await db_session.get(Pool, 1)) is not None
    assert (await db_session.get(Transfer, 1)) is not None
    assert (await db_session.get(Mandate, 1)) is not None
    assert len((await db_session.execute(select(IndexedEvent))).scalars().all()) == 4

    # Re-running at same head must be a no-op (no duplicates)
    counts2 = await index_once(test_settings, contracts, repo=repo)
    assert all(v == 0 for v in counts2.values())
