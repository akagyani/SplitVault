"""Cover receipt history filtering and deterministic descending ordering.

Revision ID: 0004_receipt_history_index
Revises: 0003_merchant_signer_safety
"""

from alembic import op


revision = "0004_receipt_history_index"
down_revision = "0003_merchant_signer_safety"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # A B-tree can be scanned backwards within one wallet prefix. Create
    # the replacement before dropping the narrower, redundant index.
    op.create_index(
        "idx_receipts_wallet_order",
        "tx_receipts",
        ["wallet_address", "at_unix", "created_at", "id"],
    )
    op.drop_index("idx_receipts_wallet_at", table_name="tx_receipts")


def downgrade() -> None:
    op.create_index("idx_receipts_wallet_at", "tx_receipts", ["wallet_address", "at_unix"])
    op.drop_index("idx_receipts_wallet_order", table_name="tx_receipts")
