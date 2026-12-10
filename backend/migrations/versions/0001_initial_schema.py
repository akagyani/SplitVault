"""Initial SplitVault schema with Supabase RLS.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-11
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0001_initial_schema"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

TABLES = (
    "users",
    "wallets",
    "pools",
    "pool_contributions",
    "transfers",
    "mandates",
    "mandate_charges",
    "tx_receipts",
    "indexer_cursors",
    "indexed_events",
    "idempotency_keys",
    "rate_limits",
    "merchant_charge_jobs",
)


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("privy_did", sa.Text(), nullable=False, unique=True),
        sa.Column("email", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "wallets",
        sa.Column("address", sa.String(42), primary_key=True),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("wallet_type", sa.String(32), nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("idx_wallets_user_id", "wallets", ["user_id"])

    op.create_table(
        "pools",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("chain_id", sa.Integer(), nullable=False),
        sa.Column("contract_address", sa.String(42), nullable=False),
        sa.Column("creator_address", sa.String(42), nullable=False),
        sa.Column("vendor_address", sa.String(42), nullable=False),
        sa.Column("title", sa.String(128), nullable=False),
        sa.Column("target_amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("total_deposited", sa.Numeric(78, 0), nullable=False),
        sa.Column("total_refunded", sa.Numeric(78, 0), nullable=False),
        sa.Column("deadline_unix", sa.BigInteger(), nullable=False),
        sa.Column("expected_participants", sa.Integer(), nullable=False),
        sa.Column("participant_count", sa.Integer(), nullable=False),
        sa.Column("settled", sa.Boolean(), nullable=False),
        sa.Column("cancelled", sa.Boolean(), nullable=False),
        sa.Column("created_tx_hash", sa.String(66), nullable=False),
        sa.Column("settled_tx_hash", sa.String(66), nullable=True),
        sa.Column("cancelled_tx_hash", sa.String(66), nullable=True),
        sa.Column("created_block", sa.BigInteger(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("idx_pools_creator", "pools", ["creator_address", "id"])
    op.create_index("idx_pools_vendor", "pools", ["vendor_address", "id"])
    op.create_index("idx_pools_chain_contract", "pools", ["chain_id", "contract_address"])

    op.create_table(
        "pool_contributions",
        sa.Column("pool_id", sa.BigInteger(), sa.ForeignKey("pools.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("contributor_address", sa.String(42), primary_key=True),
        sa.Column("chain_id", sa.Integer(), nullable=False),
        sa.Column("contract_address", sa.String(42), nullable=False),
        sa.Column("amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("refunded_amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("last_tx_hash", sa.String(66), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("idx_pool_contrib_user", "pool_contributions", ["contributor_address", "pool_id"])

    op.create_table(
        "transfers",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("chain_id", sa.Integer(), nullable=False),
        sa.Column("contract_address", sa.String(42), nullable=False),
        sa.Column("sender_address", sa.String(42), nullable=False),
        sa.Column("recipient_address", sa.String(42), nullable=False),
        sa.Column("amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("note", sa.String(280), nullable=False),
        sa.Column("created_at_unix", sa.BigInteger(), nullable=False),
        sa.Column("unlock_time_unix", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.SmallInteger(), nullable=False),
        sa.Column("finalized_early", sa.Boolean(), nullable=True),
        sa.Column("initiated_tx_hash", sa.String(66), nullable=False),
        sa.Column("resolved_tx_hash", sa.String(66), nullable=True),
        sa.Column("created_block", sa.BigInteger(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("idx_transfers_sender", "transfers", ["sender_address", "id"])
    op.create_index("idx_transfers_recipient", "transfers", ["recipient_address", "id"])
    op.create_index("idx_transfers_status_unlock", "transfers", ["status", "unlock_time_unix"])

    op.create_table(
        "mandates",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("chain_id", sa.Integer(), nullable=False),
        sa.Column("contract_address", sa.String(42), nullable=False),
        sa.Column("payer_address", sa.String(42), nullable=False),
        sa.Column("payee_address", sa.String(42), nullable=False),
        sa.Column("label", sa.String(100), nullable=False),
        sa.Column("max_amount_per_period", sa.Numeric(78, 0), nullable=False),
        sa.Column("period_seconds", sa.BigInteger(), nullable=False),
        sa.Column("last_charged_at_unix", sa.BigInteger(), nullable=False),
        sa.Column("next_charge_at_unix", sa.BigInteger(), nullable=False),
        sa.Column("total_charged", sa.Numeric(78, 0), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_tx_hash", sa.String(66), nullable=False),
        sa.Column("revoked_tx_hash", sa.String(66), nullable=True),
        sa.Column("created_block", sa.BigInteger(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("idx_mandates_payer", "mandates", ["payer_address", "id"])
    op.create_index("idx_mandates_payee", "mandates", ["payee_address", "id"])
    op.create_index("idx_mandates_active_next", "mandates", ["active", "next_charge_at_unix"])

    op.create_table(
        "mandate_charges",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("mandate_id", sa.BigInteger(), sa.ForeignKey("mandates.id", ondelete="CASCADE"), nullable=False),
        sa.Column("chain_id", sa.Integer(), nullable=False),
        sa.Column("contract_address", sa.String(42), nullable=False),
        sa.Column("amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("charged_at_unix", sa.BigInteger(), nullable=False),
        sa.Column("next_charge_at_unix", sa.BigInteger(), nullable=False),
        sa.Column("tx_hash", sa.String(66), nullable=False, unique=True),
        sa.Column("block_number", sa.BigInteger(), nullable=False),
    )
    op.create_index("idx_mandate_charges_mandate", "mandate_charges", ["mandate_id", "charged_at_unix"])

    op.create_table(
        "tx_receipts",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("wallet_address", sa.String(42), nullable=False),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("ref_id", sa.String(64), nullable=False),
        sa.Column("event", sa.String(64), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("amount", sa.Numeric(78, 0), nullable=True),
        sa.Column("direction", sa.String(16), nullable=False),
        sa.Column("status_label", sa.String(64), nullable=False),
        sa.Column("tone", sa.String(16), nullable=False),
        sa.Column("at_unix", sa.BigInteger(), nullable=False),
        sa.Column("at_label", sa.String(64), nullable=False),
        sa.Column("tx_hash", sa.String(66), nullable=False),
        sa.Column("details_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("wallet_address", "kind", "ref_id", "event", "tx_hash", name="uq_receipt_dedup"),
    )
    op.create_index("idx_receipts_wallet_at", "tx_receipts", ["wallet_address", "at_unix"])

    op.create_table(
        "indexer_cursors",
        sa.Column("contract_address", sa.String(42), primary_key=True),
        sa.Column("chain_id", sa.Integer(), nullable=False),
        sa.Column("last_block", sa.BigInteger(), nullable=False),
        sa.Column("last_block_hash", sa.String(66), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "indexed_events",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("chain_id", sa.Integer(), nullable=False),
        sa.Column("contract_address", sa.String(42), nullable=False),
        sa.Column("event_name", sa.String(64), nullable=False),
        sa.Column("block_number", sa.BigInteger(), nullable=False),
        sa.Column("block_hash", sa.String(66), nullable=False),
        sa.Column("tx_hash", sa.String(66), nullable=False),
        sa.Column("log_index", sa.Integer(), nullable=False),
        sa.Column("args_json", sa.JSON(), nullable=False),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("chain_id", "tx_hash", "log_index", name="uq_indexed_event"),
    )
    op.create_index("idx_events_contract_block", "indexed_events", ["contract_address", "block_number"])

    op.create_table(
        "idempotency_keys",
        sa.Column("scope", sa.String(64), primary_key=True),
        sa.Column("key", sa.String(128), primary_key=True),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("response_status", sa.Integer(), nullable=False),
        sa.Column("response_body", sa.JSON(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "rate_limits",
        sa.Column("key", sa.String(128), primary_key=True),
        sa.Column("window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("hit_count", sa.Integer(), nullable=False),
    )

    op.create_table(
        "merchant_charge_jobs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("mandate_id", sa.BigInteger(), nullable=False),
        sa.Column("requested_by_user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("amount", sa.Numeric(78, 0), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("tx_hash", sa.String(66), nullable=True),
        sa.Column("error_code", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("idx_charge_jobs_mandate", "merchant_charge_jobs", ["mandate_id", "created_at"])

    if op.get_bind().dialect.name == "postgresql":
        for table in TABLES:
            op.execute(sa.text(f'ALTER TABLE "{table}" ENABLE ROW LEVEL SECURITY'))


def downgrade() -> None:
    for table in reversed(TABLES):
        op.drop_table(table)
