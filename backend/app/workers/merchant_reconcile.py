"""Read-only inventory of unresolved merchant charges; never signs or sends transactions."""

import asyncio
import json

from sqlalchemy import select

from app.core.exceptions import AppError
from app.db.session import dispose_engine, get_session_factory
from app.models.operations import MerchantChargeJob
from app.services.blockchain.contracts import ContractReadService
from app.services.blockchain.provider import BlockchainProviderService


async def inspect_job(job: MerchantChargeJob, contracts: ContractReadService) -> dict:
    result = {
        "job_id": job.id,
        "mandate_id": job.mandate_id,
        "job_status": job.status,
        "signer_address": job.signer_address,
        "nonce": job.signer_nonce,
        "tx_hash": job.tx_hash,
        "error_code": job.error_code,
    }
    if not job.tx_hash:
        result["chain_observation"] = "no-hash-recorded"
        return result
    try:
        receipt = await contracts.get_transaction_receipt(job.tx_hash)
    except AppError as exc:
        result["chain_observation"] = "rpc-error"
        result["rpc_error_code"] = exc.code
        return result
    if receipt is None:
        # Not visible at the queried RPC is not proof the transaction was never sent.
        result["chain_observation"] = "receipt-not-visible"
    else:
        result["chain_observation"] = {
            0: "mined-reverted",
            1: "mined-success-event-not-verified",
        }.get(receipt.get("status"), "receipt-status-unknown")
        result["block_number"] = receipt.get("blockNumber")
    return result


async def main() -> None:
    contracts = ContractReadService(BlockchainProviderService())
    try:
        async with get_session_factory()() as session:
            stmt = (
                select(MerchantChargeJob)
                .where(MerchantChargeJob.status.in_(["PENDING", "SUBMITTED"]))
                .order_by(MerchantChargeJob.created_at)
            )
            jobs = (await session.execute(stmt)).scalars().all()
        for job in jobs:
            print(json.dumps(await inspect_job(job, contracts)))
        print(f"Unresolved jobs: {len(jobs)}. No database changes or transactions sent.")
    finally:
        await dispose_engine()


if __name__ == "__main__":
    asyncio.run(main())
