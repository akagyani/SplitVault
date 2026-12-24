"""Authenticated merchant charge endpoint."""

import re

from fastapi import APIRouter, Depends, Header

from app.api.dependencies import MerchantCaller, get_contract_service, get_identity_repo, get_merchant_caller, get_vault_repo
from app.core.config import Settings, get_settings
from app.core.exceptions import AppError, UnauthorizedError
from app.repositories.identity_repo import IdentityRepository
from app.repositories.vault_repo import VaultRepository
from app.schemas.vault import MerchantChargeRequest, MerchantChargeResponse
from app.services.blockchain.contracts import ContractReadService
from app.services.merchant.merchant_service import MerchantPaymentService

router = APIRouter(prefix="/merchant", tags=["merchant"])
_IDEMPOTENCY_KEY = re.compile(r"[A-Za-z0-9._:-]{1,128}")


@router.post("/charge", response_model=MerchantChargeResponse)
async def charge_mandate(
    payload: MerchantChargeRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    caller: MerchantCaller = Depends(get_merchant_caller),
    repo: VaultRepository = Depends(get_vault_repo),
    identity_repo: IdentityRepository = Depends(get_identity_repo),
    contracts: ContractReadService = Depends(get_contract_service),
    settings: Settings = Depends(get_settings),
) -> MerchantChargeResponse:
    if idempotency_key is not None and not _IDEMPOTENCY_KEY.fullmatch(idempotency_key):
        raise AppError("Invalid Idempotency-Key header.", code="bad-request", status_code=400)

    user = await identity_repo.get_user_by_did(caller.identity.privy_did)
    if user is None:
        raise UnauthorizedError("Authentication required.")

    svc = MerchantPaymentService(repo, contracts, settings)
    _, body = await svc.execute_demo_charge(
        mandate_id=int(payload.mandateId),
        amount=int(payload.amount) if payload.amount is not None else None,
        rate_limit_key=user.id,
        verified_wallets=caller.identity.wallet_addresses,
        requested_by_user_id=user.id,
        idempotency_key=idempotency_key,
    )
    return MerchantChargeResponse(hash=body["hash"])
