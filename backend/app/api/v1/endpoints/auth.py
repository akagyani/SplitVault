"""Authentication session endpoint."""

from fastapi import APIRouter, Depends

from app.api.dependencies import get_current_identity, get_identity_repo
from app.repositories.identity_repo import IdentityRepository
from app.schemas.vault import SessionResponse, WalletDto
from app.services.auth.privy_service import AuthenticatedIdentity

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/session", response_model=SessionResponse)
async def sync_session(
    identity: AuthenticatedIdentity = Depends(get_current_identity),
    identity_repo: IdentityRepository = Depends(get_identity_repo),
) -> SessionResponse:
    user = await identity_repo.get_user_by_did(identity.privy_did)
    assert user is not None
    primary = identity.primary_wallet or ""
    return SessionResponse(
        userId=user.id,
        privyDid=user.privy_did,
        primaryWallet=primary,
        wallets=[WalletDto(address=addr, walletType=w_type) for addr, w_type in identity.wallets],
    )
