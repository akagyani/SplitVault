"""FastAPI dependency injection for auth, DB repositories, and blockchain services."""

from dataclasses import dataclass
from functools import lru_cache

from fastapi import Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.exceptions import UnauthorizedError
from app.core.security import constant_time_equals
from app.db.session import get_db_session
from app.repositories.identity_repo import IdentityRepository
from app.repositories.vault_repo import VaultRepository
from app.services.auth.privy_service import AuthenticatedIdentity, PrivyAuthService
from app.services.blockchain.contracts import ContractReadService
from app.services.blockchain.provider import BlockchainProviderService


@lru_cache(maxsize=1)
def get_auth_service() -> PrivyAuthService:
    return PrivyAuthService(get_settings())


@lru_cache(maxsize=1)
def get_provider_service() -> BlockchainProviderService:
    return BlockchainProviderService(get_settings())


@lru_cache(maxsize=1)
def get_contract_service() -> ContractReadService:
    return ContractReadService(get_provider_service(), get_settings())


def get_vault_repo(
    session: AsyncSession = Depends(get_db_session),
) -> VaultRepository:
    return VaultRepository(session)


def get_identity_repo(
    session: AsyncSession = Depends(get_db_session),
) -> IdentityRepository:
    return IdentityRepository(session)


def _extract_bearer(authorization: str | None) -> str | None:
    if not authorization:
        return None

    parts = authorization.split(" ", 1)

    if (
        len(parts) != 2
        or parts[0].lower() != "bearer"
        or not parts[1].strip()
    ):
        raise UnauthorizedError("Invalid Authorization header.")

    return parts[1].strip()


async def get_current_identity(
    request: Request,
    authorization: str | None = Header(default=None),
    auth_svc: PrivyAuthService = Depends(get_auth_service),
    identity_repo: IdentityRepository = Depends(get_identity_repo),
) -> AuthenticatedIdentity:
    """Require a valid Privy JWT and return verified wallets."""

    token = _extract_bearer(authorization)

    if not token:
        raise UnauthorizedError("Sign in to continue.")

    # Reads may use the short-lived bounded cache; writes must check current
    # wallet ownership with Privy before updating any payment-related state.
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        identity = await auth_svc.authenticate(token, force_wallet_refresh=True)
    else:
        identity = await auth_svc.authenticate(token)

    await identity_repo.sync_user_with_wallets(
        identity.privy_did,
        identity.email,
        list(identity.wallets),
    )

    return identity


async def get_optional_identity(
    authorization: str | None = Header(default=None),
    auth_svc: PrivyAuthService = Depends(get_auth_service),
) -> AuthenticatedIdentity | None:
    """Optionally verify Privy JWT when Authorization is present."""

    token = _extract_bearer(authorization)

    if not token:
        return None

    return await auth_svc.authenticate(token)


@dataclass(frozen=True)
class MerchantCaller:
    """A verified user, optionally calling through an internal adapter."""

    identity: AuthenticatedIdentity
    is_internal_adapter: bool


async def get_merchant_caller(
    authorization: str | None = Header(default=None),
    x_internal_service_key: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
    auth_svc: PrivyAuthService = Depends(get_auth_service),
    identity_repo: IdentityRepository = Depends(get_identity_repo),
) -> MerchantCaller:
    """Require verified user authentication for every merchant charge."""

    expected = (
        settings.internal_service_key.get_secret_value()
        if settings.internal_service_key
        else None
    )

    is_internal = constant_time_equals(
        x_internal_service_key,
        expected,
    )

    token = _extract_bearer(authorization)

    if not token:
        raise UnauthorizedError("Authentication required.")

    identity = await auth_svc.authenticate(token, force_wallet_refresh=True)

    await identity_repo.sync_user_with_wallets(
        identity.privy_did,
        identity.email,
        list(identity.wallets),
    )

    return MerchantCaller(
        identity=identity,
        is_internal_adapter=is_internal,
    )