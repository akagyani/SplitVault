"""Indexed read endpoints for pools, transfers, and mandates."""

from decimal import Decimal

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import get_current_identity, get_optional_identity, get_vault_repo
from app.core.config import Settings, get_settings
from app.repositories.vault_repo import VaultRepository
from app.schemas.vault import (
    MandateDto,
    MandateListResponse,
    MandateTxHashes,
    PoolDto,
    PoolListResponse,
    PoolTxHashes,
    TransferDto,
    TransferListResponse,
    TransferTxHashes,
)
from app.services.auth.privy_service import AuthenticatedIdentity
from app.services.mandates.mandate_service import MandateService
from app.services.pools.pool_service import PoolService
from app.services.transfers.transfer_service import TransferService

router = APIRouter(tags=["vault"])


@router.get("/pools", response_model=PoolListResponse)
async def list_pools(
    limit: int = Query(default=50, ge=1, le=100),
    cursor: int | None = Query(default=None, ge=1),
    identity: AuthenticatedIdentity | None = Depends(get_optional_identity),
    repo: VaultRepository = Depends(get_vault_repo),
    settings: Settings = Depends(get_settings),
) -> PoolListResponse:
    svc = PoolService(repo, settings.chain_id)
    wallets = identity.wallet_addresses if identity else None
    pools, my_contribs = await svc.list_pools(limit=limit, cursor=cursor, wallet_addresses=wallets)
    items = [
        PoolDto(
            id=str(p.id),
            creator=p.creator_address,
            vendor=p.vendor_address,
            title=p.title,
            targetAmount=str(int(p.target_amount)),
            totalDeposited=str(int(p.total_deposited)),
            deadline=str(p.deadline_unix),
            expectedParticipants=str(p.expected_participants),
            participantCount=str(p.participant_count),
            settled=p.settled,
            cancelled=p.cancelled,
            myContribution=str(int(my_contribs.get(p.id, Decimal(0)))),
            txHashes=PoolTxHashes(created=p.created_tx_hash, settled=p.settled_tx_hash, cancelled=p.cancelled_tx_hash),
        )
        for p in pools
    ]
    next_cursor = str(pools[-1].id) if len(pools) == limit else None
    return PoolListResponse(pools=items, nextCursor=next_cursor)


@router.get("/transfers", response_model=TransferListResponse)
async def list_transfers(
    limit: int = Query(default=50, ge=1, le=100),
    cursor: int | None = Query(default=None, ge=1),
    role: str = Query(default="all", pattern="^(all|sender|recipient)$"),
    status: int | None = Query(default=None, ge=0, le=2),
    identity: AuthenticatedIdentity = Depends(get_current_identity),
    repo: VaultRepository = Depends(get_vault_repo),
    settings: Settings = Depends(get_settings),
) -> TransferListResponse:
    svc = TransferService(repo, settings.chain_id)
    rows = await svc.list_transfers(
        identity.wallet_addresses, limit=limit, cursor=cursor, role=role, status=status
    )
    items = [
        TransferDto(
            id=str(t.id),
            sender=t.sender_address,
            recipient=t.recipient_address,
            amount=str(int(t.amount)),
            note=t.note,
            createdAt=str(t.created_at_unix),
            unlockTime=str(t.unlock_time_unix),
            status=t.status,
            txHashes=TransferTxHashes(initiated=t.initiated_tx_hash, resolved=t.resolved_tx_hash),
        )
        for t in rows
    ]
    next_cursor = str(rows[-1].id) if len(rows) == limit else None
    return TransferListResponse(transfers=items, nextCursor=next_cursor)


@router.get("/mandates", response_model=MandateListResponse)
async def list_mandates(
    limit: int = Query(default=50, ge=1, le=100),
    cursor: int | None = Query(default=None, ge=1),
    active: bool | None = Query(default=None),
    identity: AuthenticatedIdentity = Depends(get_current_identity),
    repo: VaultRepository = Depends(get_vault_repo),
    settings: Settings = Depends(get_settings),
) -> MandateListResponse:
    svc = MandateService(repo, settings.chain_id)
    rows = await svc.list_mandates(identity.wallet_addresses, limit=limit, cursor=cursor, active=active)
    items = [
        MandateDto(
            id=str(m.id),
            payer=m.payer_address,
            payee=m.payee_address,
            label=m.label,
            maxAmountPerPeriod=str(int(m.max_amount_per_period)),
            periodSeconds=str(m.period_seconds),
            lastChargedAt=str(m.last_charged_at_unix),
            totalCharged=str(int(m.total_charged)),
            active=m.active,
            txHashes=MandateTxHashes(created=m.created_tx_hash, revoked=m.revoked_tx_hash),
        )
        for m in rows
    ]
    next_cursor = str(rows[-1].id) if len(rows) == limit else None
    return MandateListResponse(mandates=items, nextCursor=next_cursor)
