"""Repository for indexed pools, transfers, mandates, receipts, and operational tables."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, desc, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import normalize_address
from app.models.operations import (
    IdempotencyKey,
    IndexedEvent,
    IndexerCursor,
    MerchantChargeJob,
    RateLimit,
    TxReceipt,
)
from app.models.vault import Mandate, MandateCharge, Pool, PoolContribution, Transfer


class VaultRepository:
    """Async repository encapsulating indexed on-chain state and metadata."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # ------------------------------------------------------------------ Pools

    async def list_pools(
        self,
        *,
        limit: int = 50,
        cursor: int | None = None,
        wallet_addresses: list[str] | None = None,
    ) -> tuple[list[Pool], dict[int, Decimal]]:
        stmt = select(Pool).order_by(desc(Pool.id)).limit(limit)
        if cursor is not None:
            stmt = stmt.where(Pool.id < cursor)
        pools = list((await self.session.execute(stmt)).scalars().all())

        contributions: dict[int, Decimal] = {}
        if pools and wallet_addresses:
            pool_ids = [p.id for p in pools]
            normalized = [normalize_address(w) for w in wallet_addresses]
            c_stmt = select(PoolContribution).where(
                and_(
                    PoolContribution.pool_id.in_(pool_ids),
                    PoolContribution.contributor_address.in_(normalized),
                )
            )
            for row in (await self.session.execute(c_stmt)).scalars().all():
                contributions[row.pool_id] = contributions.get(row.pool_id, Decimal(0)) + row.amount
        return pools, contributions

    async def get_pool(self, pool_id: int) -> Pool | None:
        return await self.session.get(Pool, pool_id)

    async def upsert_pool(self, pool: Pool) -> Pool:
        merged = await self.session.merge(pool)
        await self.session.commit()
        return merged

    async def upsert_contribution(self, contrib: PoolContribution) -> PoolContribution:
        merged = await self.session.merge(contrib)
        await self.session.commit()
        return merged

    # -------------------------------------------------------------- Transfers

    async def list_transfers_for_wallets(
        self,
        wallet_addresses: list[str],
        *,
        limit: int = 50,
        cursor: int | None = None,
        role: str = "all",
        status: int | None = None,
    ) -> list[Transfer]:
        if not wallet_addresses:
            return []
        addrs = [normalize_address(w) for w in wallet_addresses]

        if role == "sender":
            owner_filter = Transfer.sender_address.in_(addrs)
        elif role == "recipient":
            owner_filter = Transfer.recipient_address.in_(addrs)
        else:
            owner_filter = or_(Transfer.sender_address.in_(addrs), Transfer.recipient_address.in_(addrs))

        stmt = select(Transfer).where(owner_filter).order_by(desc(Transfer.id)).limit(limit)
        if cursor is not None:
            stmt = stmt.where(Transfer.id < cursor)
        if status is not None:
            stmt = stmt.where(Transfer.status == status)
        return list((await self.session.execute(stmt)).scalars().all())

    async def upsert_transfer(self, transfer: Transfer) -> Transfer:
        merged = await self.session.merge(transfer)
        await self.session.commit()
        return merged

    # --------------------------------------------------------------- Mandates

    async def list_mandates_for_wallets(
        self,
        wallet_addresses: list[str],
        *,
        limit: int = 50,
        cursor: int | None = None,
        active: bool | None = None,
    ) -> list[Mandate]:
        if not wallet_addresses:
            return []
        addrs = [normalize_address(w) for w in wallet_addresses]
        stmt = (
            select(Mandate)
            .where(or_(Mandate.payer_address.in_(addrs), Mandate.payee_address.in_(addrs)))
            .order_by(desc(Mandate.id))
            .limit(limit)
        )
        if cursor is not None:
            stmt = stmt.where(Mandate.id < cursor)
        if active is not None:
            stmt = stmt.where(Mandate.active == active)
        return list((await self.session.execute(stmt)).scalars().all())

    async def upsert_mandate(self, mandate: Mandate) -> Mandate:
        merged = await self.session.merge(mandate)
        await self.session.commit()
        return merged

    async def record_mandate_charge(self, charge: MandateCharge) -> None:
        self.session.add(charge)
        try:
            await self.session.commit()
        except IntegrityError:
            await self.session.rollback()

    # --------------------------------------------------------------- Receipts

    async def list_receipts(self, wallet_addresses: list[str], *, limit: int = 100) -> list[TxReceipt]:
        if not wallet_addresses:
            return []
        addrs = [normalize_address(w) for w in wallet_addresses]
        stmt = (
            select(TxReceipt)
            .where(TxReceipt.wallet_address.in_(addrs))
            .order_by(desc(TxReceipt.at_unix), desc(TxReceipt.created_at))
            .limit(limit)
        )
        return list((await self.session.execute(stmt)).scalars().all())

    async def create_receipt(self, receipt: TxReceipt) -> tuple[TxReceipt, bool]:
        """Insert receipt; returns (receipt, deduplicated)."""
        self.session.add(receipt)
        try:
            await self.session.commit()
            return receipt, False
        except IntegrityError:
            await self.session.rollback()
            stmt = select(TxReceipt).where(
                and_(
                    TxReceipt.wallet_address == receipt.wallet_address,
                    TxReceipt.kind == receipt.kind,
                    TxReceipt.ref_id == receipt.ref_id,
                    TxReceipt.event == receipt.event,
                    TxReceipt.tx_hash == receipt.tx_hash,
                )
            )
            existing = (await self.session.execute(stmt)).scalar_one()
            return existing, True

    # -------------------------------------------------------- Indexer & Events

    async def get_cursor(self, contract_address: str) -> IndexerCursor | None:
        return await self.session.get(IndexerCursor, normalize_address(contract_address))

    async def list_cursors(self) -> list[IndexerCursor]:
        return list((await self.session.execute(select(IndexerCursor))).scalars().all())

    async def upsert_cursor(self, cursor: IndexerCursor) -> None:
        await self.session.merge(cursor)
        await self.session.commit()

    async def record_indexed_event(self, event: IndexedEvent) -> bool:
        """Persist event if unseen; returns False if duplicate."""
        self.session.add(event)
        try:
            await self.session.commit()
            return True
        except IntegrityError:
            await self.session.rollback()
            return False

    async def delete_events_after_block(self, contract_address: str, block_number: int) -> None:
        """Remove indexed events above `block_number` during reorg rollback."""
        from sqlalchemy import delete

        stmt = delete(IndexedEvent).where(
            and_(
                IndexedEvent.contract_address == normalize_address(contract_address),
                IndexedEvent.block_number > block_number,
            )
        )
        await self.session.execute(stmt)
        await self.session.commit()

    async def has_inflight_merchant_job(self, mandate_id: int, within_seconds: int = 30) -> bool:
        """Return True if a PENDING or SUBMITTED job exists for `mandate_id` recently."""
        cutoff = datetime.now(timezone.utc) - timedelta(seconds=within_seconds)
        stmt = select(MerchantChargeJob).where(
            and_(
                MerchantChargeJob.mandate_id == mandate_id,
                MerchantChargeJob.status.in_(["PENDING", "SUBMITTED"]),
                MerchantChargeJob.created_at >= cutoff,
            )
        )
        return (await self.session.execute(stmt)).scalar_one_or_none() is not None

    # ----------------------------------------- Rate Limits, Idempotency & Jobs

    async def check_and_increment_rate_limit(self, key: str, *, max_hits: int, window_seconds: int) -> bool:
        """Return True if allowed, False if rate-limited."""
        now = datetime.now(timezone.utc)
        row = await self.session.get(RateLimit, key)
        if row is None:
            self.session.add(RateLimit(key=key, window_start=now, hit_count=1))
            await self.session.commit()
            return True

        window_start = row.window_start if row.window_start.tzinfo else row.window_start.replace(tzinfo=timezone.utc)
        if (now - window_start).total_seconds() >= window_seconds:
            row.window_start = now
            row.hit_count = 1
            await self.session.commit()
            return True

        if row.hit_count >= max_hits:
            return False

        row.hit_count += 1
        await self.session.commit()
        return True

    async def get_idempotency(self, scope: str, key: str) -> IdempotencyKey | None:
        row = await self.session.get(IdempotencyKey, (scope, key))
        if row is None:
            return None
        expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)
        if expires <= datetime.now(timezone.utc):
            await self.session.delete(row)
            await self.session.commit()
            return None
        return row

    async def save_idempotency(
        self,
        scope: str,
        key: str,
        request_hash: str,
        status: int,
        body: dict[str, Any],
        ttl_seconds: int = 86_400,
    ) -> None:
        expires = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
        await self.session.merge(
            IdempotencyKey(
                scope=scope,
                key=key,
                request_hash=request_hash,
                response_status=status,
                response_body=body,
                expires_at=expires,
            )
        )
        await self.session.commit()

    async def create_merchant_job(self, job: MerchantChargeJob) -> MerchantChargeJob:
        self.session.add(job)
        await self.session.commit()
        return job

    async def update_merchant_job(
        self, job_id: str, *, status: str, tx_hash: str | None = None, error_code: str | None = None
    ) -> None:
        job = await self.session.get(MerchantChargeJob, job_id)
        if job is not None:
            job.status = status
            if tx_hash is not None:
                job.tx_hash = tx_hash
            if error_code is not None:
                job.error_code = error_code
            await self.session.commit()
