"""Indexed on-chain domain models (pools, contributions, transfers, mandates, charges)."""

from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Index, Integer, Numeric, SmallInteger, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Pool(Base):
    __tablename__ = "pools"
    __table_args__ = (
        Index("idx_pools_creator", "creator_address", "id"),
        Index("idx_pools_vendor", "vendor_address", "id"),
        Index("idx_pools_chain_contract", "chain_id", "contract_address"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    creator_address: Mapped[str] = mapped_column(String(42), nullable=False)
    vendor_address: Mapped[str] = mapped_column(String(42), nullable=False)
    title: Mapped[str] = mapped_column(String(128), nullable=False)
    target_amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    total_deposited: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False, default=Decimal(0))
    total_refunded: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False, default=Decimal(0))
    deadline_unix: Mapped[int] = mapped_column(BigInteger, nullable=False)
    expected_participants: Mapped[int] = mapped_column(Integer, nullable=False)
    participant_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    settled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    cancelled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_tx_hash: Mapped[str] = mapped_column(String(66), nullable=False)
    settled_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    cancelled_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    created_block: Mapped[int] = mapped_column(BigInteger, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )


class PoolContribution(Base):
    __tablename__ = "pool_contributions"
    __table_args__ = (Index("idx_pool_contrib_user", "contributor_address", "pool_id"),)

    pool_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("pools.id", ondelete="CASCADE"), primary_key=True)
    contributor_address: Mapped[str] = mapped_column(String(42), primary_key=True)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False, default=Decimal(0))
    refunded_amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False, default=Decimal(0))
    last_tx_hash: Mapped[str] = mapped_column(String(66), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )


class Transfer(Base):
    __tablename__ = "transfers"
    __table_args__ = (
        Index("idx_transfers_sender", "sender_address", "id"),
        Index("idx_transfers_recipient", "recipient_address", "id"),
        Index("idx_transfers_status_unlock", "status", "unlock_time_unix"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    sender_address: Mapped[str] = mapped_column(String(42), nullable=False)
    recipient_address: Mapped[str] = mapped_column(String(42), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    note: Mapped[str] = mapped_column(String(280), nullable=False, default="")
    created_at_unix: Mapped[int] = mapped_column(BigInteger, nullable=False)
    unlock_time_unix: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    finalized_early: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    initiated_tx_hash: Mapped[str] = mapped_column(String(66), nullable=False)
    resolved_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    created_block: Mapped[int] = mapped_column(BigInteger, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )


class Mandate(Base):
    __tablename__ = "mandates"
    __table_args__ = (
        Index("idx_mandates_payer", "payer_address", "id"),
        Index("idx_mandates_payee", "payee_address", "id"),
        Index("idx_mandates_active_next", "active", "next_charge_at_unix"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    payer_address: Mapped[str] = mapped_column(String(42), nullable=False)
    payee_address: Mapped[str] = mapped_column(String(42), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    max_amount_per_period: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    period_seconds: Mapped[int] = mapped_column(BigInteger, nullable=False)
    last_charged_at_unix: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    next_charge_at_unix: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    total_charged: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False, default=Decimal(0))
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_tx_hash: Mapped[str] = mapped_column(String(66), nullable=False)
    revoked_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    created_block: Mapped[int] = mapped_column(BigInteger, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=_utcnow, onupdate=_utcnow
    )


class MandateCharge(Base):
    __tablename__ = "mandate_charges"
    __table_args__ = (Index("idx_mandate_charges_mandate", "mandate_id", "charged_at_unix"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    mandate_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("mandates.id", ondelete="CASCADE"), nullable=False)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(78, 0), nullable=False)
    charged_at_unix: Mapped[int] = mapped_column(BigInteger, nullable=False)
    next_charge_at_unix: Mapped[int] = mapped_column(BigInteger, nullable=False)
    tx_hash: Mapped[str] = mapped_column(String(66), nullable=False, unique=True)
    block_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
