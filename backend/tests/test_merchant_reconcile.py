"""Read-only reconciliation must not turn absent receipts into failed jobs."""

from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.operations import MerchantChargeJob
from app.workers.merchant_reconcile import inspect_job


@pytest.mark.parametrize(
    ("receipt", "observation"),
    [(None, "receipt-not-visible"), ({"status": 0}, "mined-reverted"),
     ({"status": 1}, "mined-success-event-not-verified")],
)
async def test_reconciliation_reports_without_changing_job(receipt, observation):
    job = MerchantChargeJob(
        id="test-job", mandate_id=1, amount=Decimal(10), status="SUBMITTED",
        tx_hash="0x" + "a" * 64, signer_address="0x" + "b" * 40, signer_nonce=1,
    )
    contracts = MagicMock()
    contracts.get_transaction_receipt = AsyncMock(return_value=receipt)
    result = await inspect_job(job, contracts)
    assert result["chain_observation"] == observation
    assert job.status == "SUBMITTED"
    contracts.get_transaction_receipt.assert_awaited_once_with(job.tx_hash)


async def test_reconciliation_no_hash_does_not_query_rpc():
    job = MerchantChargeJob(
        id="test-job", mandate_id=1, amount=Decimal(10), status="PENDING",
    )
    contracts = MagicMock()
    contracts.get_transaction_receipt = AsyncMock()
    assert (await inspect_job(job, contracts))["chain_observation"] == "no-hash-recorded"
    contracts.get_transaction_receipt.assert_not_awaited()
