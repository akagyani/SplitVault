"""Reserve the shared signer and track the locally signed transaction nonce.

Revision ID: 0003_merchant_signer_safety
Revises: 0002_atomic_merchant_jobs
"""

from alembic import context, op
import sqlalchemy as sa

revision = "0003_merchant_signer_safety"
down_revision = "0002_atomic_merchant_jobs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if context.is_offline_mode():
        raise RuntimeError("This migration requires an online unresolved-job check.")
    active = op.get_bind().execute(
        sa.text(
            "SELECT id FROM merchant_charge_jobs "
            "WHERE status IN ('PENDING', 'SUBMITTED') LIMIT 1"
        )
    ).first()
    if active is not None:
        raise RuntimeError(
            "Unresolved merchant jobs exist. Stop writers and reconcile them "
            "against the chain before migrating; do not blindly release them."
        )
    op.add_column("merchant_charge_jobs", sa.Column("signer_address", sa.String(42), nullable=True))
    op.add_column("merchant_charge_jobs", sa.Column("signer_nonce", sa.BigInteger(), nullable=True))
    predicate = sa.text("status IN ('PENDING', 'SUBMITTED')")
    op.create_index(
        "uq_merchant_charge_signer_inflight",
        "merchant_charge_jobs",
        ["signer_address"],
        unique=True,
        postgresql_where=predicate,
        sqlite_where=predicate,
    )


def downgrade() -> None:
    if context.is_offline_mode():
        raise RuntimeError("This migration requires an online unresolved-job check.")
    active = op.get_bind().execute(
        sa.text(
            "SELECT id FROM merchant_charge_jobs "
            "WHERE status IN ('PENDING', 'SUBMITTED') LIMIT 1"
        )
    ).first()
    if active is not None:
        raise RuntimeError("Reconcile unresolved merchant jobs before downgrading.")
    op.drop_index("uq_merchant_charge_signer_inflight", table_name="merchant_charge_jobs")
    op.drop_column("merchant_charge_jobs", "signer_nonce")
    op.drop_column("merchant_charge_jobs", "signer_address")
