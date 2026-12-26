"""Plan or explicitly reset one testnet projection for backfill.

Stop API and indexer writers, back up the database and reconcile unresolved
merchant jobs before applying. This never deletes receipts, merchant jobs or identity records.
"""

import argparse
import asyncio
import json

from sqlalchemy import delete, func, select

from app.core.config import Settings, get_settings
from app.core.security import normalize_address
from app.db.session import dispose_engine, get_session_factory
from app.models.operations import IndexedEvent, IndexerCursor, MerchantChargeJob
from app.models.vault import Mandate, MandateCharge, Pool, PoolContribution, Transfer
from app.repositories.vault_repo import VaultRepository
from app.workers.indexer import configured_contracts

_MODELS = {
    "DemoUSDC": (None, None, None),
    "GroupPoolEscrow": (Pool, PoolContribution, PoolContribution.pool_id),
    "ReversibleTransfer": (Transfer, None, None),
    "RecurringAllowance": (Mandate, MandateCharge, MandateCharge.mandate_id),
}


async def rebuild_plan(
    repo: VaultRepository,
    settings: Settings,
    contract: str,
    *,
    apply: bool = False,
    expected_address: str | None = None,
    expected_start_block: int | None = None,
) -> dict:
    """Count (or explicitly clear) only the selected contract's derived state."""
    addr = configured_contracts(settings).get(contract)
    if addr is None or contract not in _MODELS:
        raise ValueError("Selected indexer contract is not configured.")
    if apply:
        if settings.environment == "production" or settings.chain_id != 84532:
            raise ValueError("Index reset is restricted to non-production Base Sepolia.")
        if not expected_address or normalize_address(expected_address) != addr:
            raise ValueError("Explicit expected contract address must match configuration.")
        if expected_start_block != settings.indexer_start_block:
            raise ValueError("Explicit expected start block must match INDEXER_START_BLOCK.")

    def scope(model):
        return (model.chain_id == settings.chain_id) & (model.contract_address == addr)

    async with repo.indexer_transaction():
        session = repo.session
        cursor = await repo.get_cursor(addr)
        if cursor is not None and cursor.chain_id != settings.chain_id:
            raise ValueError("Cursor belongs to a different chain; refusing reset.")
        wrong_chain = select(IndexedEvent.id).where(
            IndexedEvent.contract_address == addr, IndexedEvent.chain_id != settings.chain_id,
        ).limit(1)
        if (await session.execute(wrong_chain)).scalar_one_or_none() is not None:
            raise ValueError("Event history belongs to a different chain; refusing reset.")

        parent, child, child_fk = _MODELS[contract]
        models = []
        if child is not None:
            # With globally keyed domain IDs, a mismatched child could be
            # cascade-deleted when its parent is removed. Refuse that case.
            parent_ids = select(parent.id).where(scope(parent))
            conflicting = select(child_fk).where(
                (child_fk.in_(parent_ids) & ~scope(child))
                | (scope(child) & ~child_fk.in_(parent_ids))
            ).limit(1)
            if (await session.execute(conflicting)).scalar_one_or_none() is not None:
                raise ValueError("Mismatched projection child; refusing reset.")
            models.append(child)
        if parent is not None:
            models.append(parent)
        models.extend((IndexedEvent, IndexerCursor))

        counts = {}
        for model in models:
            stmt = select(func.count()).select_from(model).where(scope(model))
            counts[model.__tablename__] = (await session.execute(stmt)).scalar_one()

        unresolved = (await session.execute(
            select(func.count()).select_from(MerchantChargeJob).where(
                MerchantChargeJob.status.in_(["PENDING", "SUBMITTED"])
            )
        )).scalar_one()
        if apply:
            if unresolved:
                raise ValueError("Reconcile unresolved merchant jobs before resetting the index.")
            # Delete children first; do not rely on SQLite FK cascades.
            for model in models:
                await session.execute(delete(model).where(scope(model)))

        return {
            "contract": contract,
            "address": addr,
            "chain_id": settings.chain_id,
            "start_block": settings.indexer_start_block,
            "rows": counts,
            "unresolved_merchant_jobs": unresolved,
            "applied": apply,
        }


async def _main(args: argparse.Namespace) -> None:
    settings = get_settings()
    try:
        async with get_session_factory()() as session:
            result = await rebuild_plan(
                VaultRepository(session), settings, args.contract,
                apply=args.apply, expected_address=args.expected_address,
                expected_start_block=args.expected_start_block,
            )
        print(json.dumps(result, indent=2))
    finally:
        await dispose_engine()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--contract", required=True, choices=sorted(_MODELS))
    parser.add_argument("--apply", action="store_true", help="Clear the selected derived index after backup.")
    parser.add_argument("--expected-address")
    parser.add_argument("--expected-start-block", type=int)
    args = parser.parse_args()
    try:
        asyncio.run(_main(args))
    except ValueError:
        # Configuration errors may include input values; do not echo them.
        parser.exit(1, "Index rebuild refused: check scope, configuration, and unresolved jobs.\n")
    except Exception:
        parser.exit(1, "Index rebuild failed: check database connectivity and exclusive worker access.\n")


if __name__ == "__main__":
    main()
