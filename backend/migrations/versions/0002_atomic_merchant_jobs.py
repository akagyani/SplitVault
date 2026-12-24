"""Enforce one unresolved merchant job per mandate.

Revision ID: 0002_atomic_merchant_jobs
Revises: 0001_initial_schema
"""

from alembic import context, op
import sqlalchemy as sa

revision = "0002_atomic_merchant_jobs"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if not context.is_offline_mode():
        duplicate = op.get_bind().execute(
            sa.text(
                "SELECT mandate_id FROM merchant_charge_jobs "
                "WHERE status IN ('PENDING', 'SUBMITTED') "
                "GROUP BY mandate_id HAVING COUNT(*) > 1 LIMIT 1"
            )
        ).first()
        if duplicate is not None:
            raise RuntimeError(
                "Duplicate unresolved merchant jobs exist. Reconcile onchain status "
                "before upgrading; do not delete or expire these jobs automatically."
            )

    predicate = sa.text("status IN ('PENDING', 'SUBMITTED')")
    op.create_index(
        "uq_merchant_charge_job_inflight",
        "merchant_charge_jobs",
        ["mandate_id"],
        unique=True,
        postgresql_where=predicate,
        sqlite_where=predicate,
    )


def downgrade() -> None:
    op.drop_index("uq_merchant_charge_job_inflight", table_name="merchant_charge_jobs")
