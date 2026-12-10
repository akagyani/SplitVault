"""Merchant charge endpoint."""

from fastapi import APIRouter, Depends, Header, Request

from app.api.dependencies import MerchantCaller, get_contract_service, get_identity_repo, get_merchant_caller, get_vault_repo
from app.core.config import Settings, get_settings
from app.repositories.identity_repo import IdentityRepository
from app.repositories.vault_repo import VaultRepository
from app.schemas.vault import MerchantChargeRequest, MerchantChargeResponse
from app.services.blockchain.contracts import ContractReadService
from app.services.merchant.merchant_service import MerchantPaymentService

router = APIRouter(prefix="/merchant", tags=["merchant"])


@router.post("/charge", response_model=MerchantChargeResponse)
async def charge_mandate(
    payload: MerchantChargeRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    caller: MerchantCaller = Depends(get_merchant_caller),
    repo: VaultRepository = Depends(get_vault_repo),
    identity_repo: IdentityRepository = Depends(get_identity_repo),
    contracts: ContractReadService = Depends(get_contract_service),
    settings: Settings = Depends(get_settings),
) -> MerchantChargeResponse:
    client_ip = request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (
        request.client.host if request.client else "local"
    )
    user_id: str | None = None
    verified_wallets: list[str] | None = None
    rate_key = client_ip

    if caller.identity is not None:
        verified_wallets = caller.identity.wallet_addresses
        user = await identity_repo.get_user_by_did(caller.identity.privy_did)
        if user is not None:
            user_id = user.id
            rate_key = user.id

    svc = MerchantPaymentService(repo, contracts, settings)
    _, body = await svc.execute_demo_charge(
        mandate_id=int(payload.mandateId),
        amount=int(payload.amount) if payload.amount is not None else None,
        rate_limit_key=rate_key,
        verified_wallets=verified_wallets,
        requested_by_user_id=user_id,
        idempotency_key=idempotency_key,
    )
    return MerchantChargeResponse(hash=body["hash"])
