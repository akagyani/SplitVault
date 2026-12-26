"""Pool service: indexed reads and GroupPoolEscrow event projection."""

from decimal import Decimal
from typing import Any

from app.core.exceptions import NotFoundError
from app.core.security import normalize_address
from app.models.vault import Pool, PoolContribution
from app.repositories.vault_repo import VaultRepository


class PoolService:
    """Manages indexed GroupPoolEscrow projections."""

    def __init__(self, repo: VaultRepository, chain_id: int) -> None:
        self._repo = repo
        self._chain_id = chain_id

    async def list_pools(
        self,
        *,
        limit: int = 50,
        cursor: int | None = None,
        wallet_addresses: list[str] | None = None,
    ) -> tuple[list[Pool], dict[int, Decimal]]:
        return await self._repo.list_pools(limit=limit, cursor=cursor, wallet_addresses=wallet_addresses)

    async def get_pool(self, pool_id: int) -> Pool:
        pool = await self._repo.get_pool(pool_id)
        if pool is None:
            raise NotFoundError("We couldn't find that pool.", code="PoolNotFound")
        return pool

    async def apply_event(self, contract_address: str, event: dict[str, Any]) -> None:
        name = event["event_name"]
        args = event["args"]
        tx_hash = event["tx_hash"]
        block_number = int(event["block_number"])
        pool_id = int(args["poolId"])

        addr = normalize_address(contract_address)
        existing = await self._repo.get_pool(pool_id)
        if existing is not None and (existing.chain_id != self._chain_id or existing.contract_address != addr):
            raise ValueError("Projection ID belongs to a different chain or contract.")

        if name == "PoolCreated":
            if existing is not None:
                raise ValueError("Creation event conflicts with an existing projection.")
            await self._repo.upsert_pool(
                Pool(
                    id=pool_id,
                    chain_id=self._chain_id,
                    contract_address=normalize_address(contract_address),
                    creator_address=normalize_address(args["creator"]),
                    vendor_address=normalize_address(args["vendor"]),
                    title=str(args["title"]),
                    target_amount=Decimal(int(args["targetAmount"])),
                    total_deposited=Decimal(0),
                    total_refunded=Decimal(0),
                    deadline_unix=int(args["deadline"]),
                    expected_participants=int(args["expectedParticipants"]),
                    participant_count=0,
                    settled=False,
                    cancelled=False,
                    created_tx_hash=tx_hash,
                    created_block=block_number,
                )
            )
            return

        pool = existing
        if pool is None:
            raise ValueError("Pool creation event is missing.")

        if name == "Contributed":
            contributor = normalize_address(args["contributor"])
            pool.total_deposited = Decimal(int(args["totalDeposited"]))
            pool.participant_count = int(args["participantCount"])
            await self._repo.upsert_pool(pool)
            await self._repo.upsert_contribution(
                PoolContribution(
                    pool_id=pool_id,
                    contributor_address=contributor,
                    chain_id=self._chain_id,
                    contract_address=normalize_address(contract_address),
                    amount=Decimal(int(args["contributorTotal"])),
                    refunded_amount=Decimal(0),
                    last_tx_hash=tx_hash,
                )
            )
        elif name == "PoolSettled":
            pool.settled = True
            pool.settled_tx_hash = tx_hash
            await self._repo.upsert_pool(pool)
        elif name == "PoolCancelled":
            pool.cancelled = True
            pool.cancelled_tx_hash = tx_hash
            await self._repo.upsert_pool(pool)
        elif name == "RefundClaimed":
            contributor = normalize_address(args["contributor"])
            refund_amt = Decimal(int(args["amount"]))
            pool.total_refunded = Decimal(int(args["totalRefunded"]))
            await self._repo.upsert_pool(pool)
            await self._repo.upsert_contribution(
                PoolContribution(
                    pool_id=pool_id,
                    contributor_address=contributor,
                    chain_id=self._chain_id,
                    contract_address=normalize_address(contract_address),
                    amount=Decimal(0),
                    refunded_amount=refund_amt,
                    last_tx_hash=tx_hash,
                )
            )
        else:
            raise ValueError("Unexpected projection event.")
