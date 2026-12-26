"""Receipts, event indexing, rate limits, idempotency, and merchant jobs."""

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    JSON,
    BigInteger,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class TxReceipt(Base):
    __tablename__ = "tx_receipts"
    __table_args__ = (
        Index("idx_receipts_wallet_order", "wallet_address", "at_unix", "created_at", "id"),
        UniqueConstraint("wallet_address", "kind", "ref_id", "event", "tx_hash", name="uq_receipt_dedup"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    wallet_address: Mapped[str] = mapped_column(String(42), nullable=False)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    ref_id: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    event: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(78, 0), nullable=True)
    direction: Mapped[str] = mapped_column(String(16), nullable=False, default="none")
    status_label: Mapped[str] = mapped_column(String(64), nullable=False)
    tone: Mapped[str] = mapped_column(String(16), nullable=False)
    at_unix: Mapped[int] = mapped_column(BigInteger, nullable=False)
    at_label: Mapped[str] = mapped_column(String(64), nullable=False, default="Date")
    tx_hash: Mapped[str] = mapped_column(String(66), nullable=False, default="")
    details_json: Mapped[list[dict[str, str]]] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class IndexerCursor(Base):
    __tablename__ = "indexer_cursors"

    contract_address: Mapped[str] = mapped_column(String(42), primary_key=True)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    last_block: Mapped[int] = mapped_column(BigInteger, nullable=False)
    last_block_hash: Mapped[str] = mapped_column(String(66), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )


class IndexedEvent(Base):
    __tablename__ = "indexed_events"
    __table_args__ = (
        UniqueConstraint("chain_id", "tx_hash", "log_index", name="uq_indexed_event"),
        Index("idx_events_contract_block", "contract_address", "block_number"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    event_name: Mapped[str] = mapped_column(String(64), nullable=False)
    block_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    block_hash: Mapped[str] = mapped_column(String(66), nullable=False)
    tx_hash: Mapped[str] = mapped_column(String(66), nullable=False)
    log_index: Mapped[int] = mapped_column(Integer, nullable=False)
    args_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)


class IdempotencyKey(Base):
    __tablename__ = "idempotency_keys"

    scope: Mapped[str] = mapped_column(String(64), primary_key=True)
    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    response_status: Mapped[int] = mapped_column(Integer, nullable=False)
    response_body: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RateLimit(Base):
    __tablename__ = "rate_limits"

    key: Mapped[str] = mapped_column(String(128), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    hit_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)


INFLIGHT_MERCHANT_JOB_PREDICATE = "status IN ('PENDING', 'SUBMITTED')"


class MerchantChargeJob(Base):
    __tablename__ = "merchant_charge_jobs"
    __table_args__ = (
        Index("idx_charge_jobs_mandate", "mandate_id", "created_at"),
        Index(
            "uq_merchant_charge_signer_inflight",
            "signer_address",
            unique=True,
            postgresql_where=text(INFLIGHT_MERCHANT_JOB_PREDICATE),
            sqlite_where=text(INFLIGHT_MERCHANT_JOB_PREDICATE),
        ),
        Index(
            "uq_merchant_charge_job_inflight",
            "mandate_id",
            unique=True,
            postgresql_where=text(INFLIGHT_MERCHANT_JOB_PREDICATE),
            sqlite_where=text(INFLIGHT_MERCHANT_JOB_PREDICATE),
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    mandate_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    requested_by_user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    signer_address: Mapped[str | None] = mapped_column(String(42), nullable=True)
    signer_nonce: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)
