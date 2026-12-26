"""Repository for indexed pools, transfers, mandates, receipts, and operational tables."""

from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import and_, case, desc, or_, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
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
        self._indexing = False

    @asynccontextmanager
    async def indexer_transaction(self):
        """Own one contract batch: ledger, projections and checkpoint commit together.

        PostgreSQL serializes indexing/reset transactions across processes.
        SQLite is supported for a single local/test worker only.
        """
        if self._indexing or self.session.new or self.session.dirty or self.session.deleted:
            raise RuntimeError("Indexer requires an exclusive clean repository session.")
        self._indexing = True
        try:
            if self.session.get_bind().dialect.name == "postgresql":
                locked = (await self.session.execute(
                    text("SELECT pg_try_advisory_xact_lock(:key)"), {"key": 0x53504C4954564155}
                )).scalar_one()
                if not locked:
                    raise RuntimeError("Another indexer transaction is active.")
            yield
            await self.session.commit()
        except BaseException:
            await self.session.rollback()
            raise
        finally:
            self._indexing = False

    async def _finish_index_write(self) -> None:
        if self._indexing:
            await self.session.flush()
        else:
            await self.session.commit()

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
            c_stmt = select(PoolContribution.pool_id, PoolContribution.amount).where(
                and_(
                    PoolContribution.pool_id.in_(pool_ids),
                    PoolContribution.contributor_address.in_(normalized),
                )
            )
            # The database stores integer base units (Numeric(78, 0)).
            # Sum with Python integers to avoid Decimal context rounding at
            # uint256 scale and avoid materializing unused ORM columns.
            totals: dict[int, int] = {}
            for pool_id, amount in await self.session.execute(c_stmt):
                totals[pool_id] = totals.get(pool_id, 0) + int(amount)
            contributions = {pool_id: Decimal(amount) for pool_id, amount in totals.items()}
        return pools, contributions

    async def get_pool(self, pool_id: int) -> Pool | None:
        return await self.session.get(Pool, pool_id)

    async def upsert_pool(self, pool: Pool) -> Pool:
        merged = await self.session.merge(pool)
        await self._finish_index_write()
        return merged

    async def upsert_contribution(self, contrib: PoolContribution) -> PoolContribution:
        merged = await self.session.merge(contrib)
        await self._finish_index_write()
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
        await self._finish_index_write()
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
        await self._finish_index_write()
        return merged

    async def record_mandate_charge(self, charge: MandateCharge) -> None:
        # A conflicting charge is not safe to ignore: the enclosing
        # indexer batch must roll back rather than advance past lost data.
        self.session.add(charge)
        await self._finish_index_write()

    # --------------------------------------------------------------- Receipts

    async def list_receipts(self, wallet_addresses: list[str], *, limit: int = 100) -> list[TxReceipt]:
        if not wallet_addresses:
            return []
        addrs = [normalize_address(w) for w in wallet_addresses]
        stmt = (
            select(TxReceipt)
            .where(TxReceipt.wallet_address.in_(addrs))
            .order_by(desc(TxReceipt.at_unix), desc(TxReceipt.created_at), desc(TxReceipt.id))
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
        await self._finish_index_write()

    async def record_indexed_event(self, event: IndexedEvent) -> bool:
        """Insert a ledger row without rolling back other work on duplicates."""
        stmt = self._insert(IndexedEvent).values(
            chain_id=event.chain_id,
            contract_address=event.contract_address,
            event_name=event.event_name,
            block_number=event.block_number,
            block_hash=event.block_hash,
            tx_hash=event.tx_hash,
            log_index=event.log_index,
            args_json=event.args_json,
        ).on_conflict_do_nothing(
            index_elements=[IndexedEvent.chain_id, IndexedEvent.tx_hash, IndexedEvent.log_index],
        ).returning(IndexedEvent.id)
        inserted = (await self.session.execute(stmt)).scalar_one_or_none() is not None
        await self._finish_index_write()
        return inserted

    async def has_uncheckpointed_events(self, contract_address: str, last_block: int) -> bool:
        """Legacy partial writes above the checkpoint must not be skipped."""
        stmt = select(IndexedEvent.id).where(
            IndexedEvent.contract_address == normalize_address(contract_address),
            IndexedEvent.block_number > last_block,
        ).limit(1)
        return (await self.session.execute(stmt)).scalar_one_or_none() is not None

    async def has_inflight_merchant_job(self, mandate_id: int) -> bool:
        """An unsettled payment does not expire based on its age."""
        stmt = (
            select(MerchantChargeJob.id)
            .where(
                MerchantChargeJob.mandate_id == mandate_id,
                MerchantChargeJob.status.in_(["PENDING", "SUBMITTED"]),
            )
            .limit(1)
        )
        return (await self.session.execute(stmt)).scalar_one_or_none() is not None

    # ----------------------------------------- Rate Limits, Idempotency & Jobs

    def _insert(self, model: Any) -> Any:
        dialect = self.session.get_bind().dialect.name
        if dialect == "postgresql":
            return pg_insert(model)
        if dialect == "sqlite":
            return sqlite_insert(model)
        raise RuntimeError(f"Unsupported database dialect: {dialect}")

    async def check_and_increment_rate_limit(self, key: str, *, max_hits: int, window_seconds: int) -> bool:
        """Reserve one hit atomically across database sessions and workers."""
        if max_hits < 1 or window_seconds < 1:
            raise ValueError("Rate limit settings must be positive.")

        now = datetime.now(timezone.utc)
        expired = RateLimit.window_start <= now - timedelta(seconds=window_seconds)
        stmt = self._insert(RateLimit).values(key=key, window_start=now, hit_count=1)
        stmt = stmt.on_conflict_do_update(
            index_elements=[RateLimit.key],
            set_={
                "window_start": case((expired, stmt.excluded.window_start), else_=RateLimit.window_start),
                "hit_count": case((expired, 1), else_=RateLimit.hit_count + 1),
            },
            where=or_(expired, RateLimit.hit_count < max_hits),
        ).returning(RateLimit.hit_count)
        result = await self.session.execute(stmt)
        allowed = result.scalar_one_or_none() is not None
        await self.session.commit()
        return allowed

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

    async def reserve_merchant_job(
        self, *, mandate_id: int, amount: Decimal, signer_address: str,
        requested_by_user_id: str | None = None,
    ) -> MerchantChargeJob | None:
        """Reserve both the mandate and the shared signing account."""
        stmt = self._insert(MerchantChargeJob).values(
            mandate_id=mandate_id,
            requested_by_user_id=requested_by_user_id,
            amount=amount,
            signer_address=normalize_address(signer_address),
            status="PENDING",
        )
        # Either partial unique index can reject a reservation.
        stmt = stmt.on_conflict_do_nothing().returning(MerchantChargeJob)
        result = await self.session.execute(stmt)
        job = result.scalar_one_or_none()
        await self.session.commit()
        return job

    async def update_merchant_job(
        self, job_id: str, *, status: str, tx_hash: str | None = None,
        error_code: str | None = None, signer_nonce: int | None = None,
    ) -> None:
        job = await self.session.get(MerchantChargeJob, job_id)
        if job is not None:
            job.status = status
            if tx_hash is not None:
                job.tx_hash = tx_hash
            if signer_nonce is not None:
                job.signer_nonce = signer_nonce
            job.error_code = error_code
            await self.session.commit()
        else:
            raise RuntimeError("Merchant charge reservation is missing.")
