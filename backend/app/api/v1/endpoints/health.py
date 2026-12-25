"""Health and readiness endpoints."""

import asyncio

from fastapi import APIRouter, Depends, Response
from sqlalchemy import text

from app.api.dependencies import get_contract_service, get_vault_repo
from app.core.config import Settings, get_settings
from app.repositories.vault_repo import VaultRepository
from app.schemas.vault import HealthResponse
from app.services.blockchain.contracts import ContractReadService

router = APIRouter(tags=["health"])


@router.get("/livez")
async def liveness(response: Response) -> dict[str, bool]:
    """Cheap process probe: no database, RPC, credentials or worker checks."""
    response.headers["Cache-Control"] = "no-store"
    return {"ok": True}


@router.get("/readyz")
async def readiness(
    response: Response,
    repo: VaultRepository = Depends(get_vault_repo),
) -> dict[str, bool]:
    """Bounded database readiness check; independent of external RPC health."""
    response.headers["Cache-Control"] = "no-store"
    try:
        async with asyncio.timeout(3):
            await repo.session.execute(text("SELECT 1"))
    except Exception:
        response.status_code = 503
        return {"ok": False}
    return {"ok": True}


@router.get("/health", response_model=HealthResponse)
async def health_check(
    response: Response,
    settings: Settings = Depends(get_settings),
    repo: VaultRepository = Depends(get_vault_repo),
    contracts: ContractReadService = Depends(get_contract_service),
) -> HealthResponse:
    db_status = "ok"
    rpc_status = "ok"
    head_block: int | None = None
    min_cursor: int | None = None

    try:
        await repo.session.execute(text("SELECT 1"))
        cursors = await repo.list_cursors()
        if cursors:
            min_cursor = min(c.last_block for c in cursors)
    except Exception:
        db_status = "error"

    try:
        head_block, _ = await contracts.get_latest_block()
    except Exception:
        rpc_status = "error"

    ok = db_status == "ok"
    if not ok:
        response.status_code = 503

    lag = (head_block - min_cursor) if (head_block is not None and min_cursor is not None) else None
    return HealthResponse(
        ok=ok,
        chainId=settings.chain_id,
        db=db_status,
        rpc=rpc_status,
        indexer={"headBlock": head_block, "minCursorBlock": min_cursor, "lagBlocks": lag},
    )
