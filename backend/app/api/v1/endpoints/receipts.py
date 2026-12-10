"""Transaction receipt endpoints."""

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import get_contract_service, get_current_identity, get_vault_repo
from app.repositories.vault_repo import VaultRepository
from app.schemas.vault import (
    ReceiptCreateRequest,
    ReceiptCreateResponse,
    ReceiptDetailDto,
    ReceiptDto,
    ReceiptListResponse,
)
from app.services.auth.privy_service import AuthenticatedIdentity
from app.services.blockchain.contracts import ContractReadService
from app.services.receipts.receipt_service import ReceiptService

router = APIRouter(prefix="/receipts", tags=["receipts"])


@router.get("", response_model=ReceiptListResponse)
async def list_receipts(
    limit: int = Query(default=100, ge=1, le=100),
    identity: AuthenticatedIdentity = Depends(get_current_identity),
    repo: VaultRepository = Depends(get_vault_repo),
) -> ReceiptListResponse:
    svc = ReceiptService(repo)
    rows = await svc.list_receipts(identity.wallet_addresses, limit=limit)
    return ReceiptListResponse(
        receipts=[
            ReceiptDto(
                id=r.id,
                kind=r.kind,
                refId=r.ref_id or None,
                event=r.event,
                title=r.title,
                summary=r.summary,
                amount=str(int(r.amount)) if r.amount is not None else None,
                direction=r.direction,
                statusLabel=r.status_label,
                tone=r.tone,
                at=r.at_unix,
                atLabel=r.at_label,
                hash=r.tx_hash or None,
                simulated=False,
                details=[ReceiptDetailDto(label=d["label"], value=d["value"]) for d in (r.details_json or [])],
            )
            for r in rows
        ]
    )


@router.post("", response_model=ReceiptCreateResponse, status_code=201)
async def create_receipt(
    payload: ReceiptCreateRequest,
    identity: AuthenticatedIdentity = Depends(get_current_identity),
    repo: VaultRepository = Depends(get_vault_repo),
    contracts: ContractReadService = Depends(get_contract_service),
) -> ReceiptCreateResponse:
    primary_wallet = identity.primary_wallet
    assert primary_wallet is not None
    svc = ReceiptService(repo, contracts)
    saved, deduplicated = await svc.save_receipt(
        wallet_address=primary_wallet,
        kind=payload.kind,
        ref_id=payload.refId,
        event=payload.event,
        title=payload.title,
        summary=payload.summary,
        amount=int(payload.amount) if payload.amount is not None else None,
        direction=payload.direction,
        status_label=payload.statusLabel,
        tone=payload.tone,
        at_unix=payload.at,
        at_label=payload.atLabel,
        tx_hash=payload.hash,
        details=[d.model_dump() for d in payload.details],
    )
    return ReceiptCreateResponse(id=saved.id, deduplicated=deduplicated)
