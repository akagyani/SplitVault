"""Privy JWT verification and server-side wallet ownership resolution."""

import asyncio
from collections import OrderedDict
from dataclasses import dataclass
import time
from typing import Any
from urllib.parse import quote

import httpx
import jwt

from app.core.config import Settings, get_settings
from app.core.exceptions import ForbiddenError, ServiceUnavailableError, UnauthorizedError
from app.core.logging import get_logger
from app.core.security import ADDRESS_RE, normalize_address

logger = get_logger(__name__)

_JWKS_TTL_SECONDS = 3600
_JWKS_REFRESH_COOLDOWN_SECONDS = 30
_USER_CACHE_TTL_SECONDS = 60
_USER_CACHE_MAX_ENTRIES = 2048
_MAX_TOKEN_LENGTH = 16_384


@dataclass(frozen=True)
class AuthenticatedIdentity:
    """Server-verified Privy identity and its owned EVM wallets."""

    privy_did: str
    email: str | None
    wallets: tuple[tuple[str, str], ...]  # (lowercase_address, wallet_type)

    @property
    def wallet_addresses(self) -> list[str]:
        return [addr for addr, _ in self.wallets]

    @property
    def primary_wallet(self) -> str | None:
        return self.wallets[0][0] if self.wallets else None


class PrivyAuthService:
    """Verifies Privy access tokens (ES256 JWKS) and resolves verified wallets."""

    def __init__(self, settings: Settings | None = None, http_client: httpx.AsyncClient | None = None) -> None:
        self._settings = settings or get_settings()
        self._http = http_client
        self._jwks_cache: tuple[float, dict[str, Any]] | None = None
        self._jwks_lock = asyncio.Lock()
        self._last_forced_refresh: float | None = None
        self._user_cache: OrderedDict[str, tuple[float, tuple[str | None, tuple[tuple[str, str], ...]]]] = OrderedDict()

    async def _client(self) -> tuple[httpx.AsyncClient, bool]:
        if self._http is not None:
            return self._http, False
        return httpx.AsyncClient(timeout=8.0), True

    async def _get_jwks(self, force_refresh: bool = False) -> dict[str, Any]:
        jwks_url = self._settings.effective_jwks_url
        if not jwks_url:
            raise ServiceUnavailableError("Privy authentication is not configured.", code="auth-not-configured")

        # Coalesce simultaneous cold-cache requests, and bound forced refreshes
        # triggered by an untrusted JWT header's unknown key identifier.
        async with self._jwks_lock:
            now = time.monotonic()
            if self._jwks_cache is not None:
                cached_at, data = self._jwks_cache
                if not force_refresh and now - cached_at < _JWKS_TTL_SECONDS:
                    return data
                if (force_refresh and self._last_forced_refresh is not None
                        and now - self._last_forced_refresh < _JWKS_REFRESH_COOLDOWN_SECONDS):
                    # The caller still verifies that its requested key exists.
                    return data
            if force_refresh:
                self._last_forced_refresh = now

            client, should_close = await self._client()
            try:
                resp = await client.get(jwks_url)
                resp.raise_for_status()
                data = resp.json()
                if (not isinstance(data, dict) or not isinstance(data.get("keys"), list)
                        or not all(isinstance(key, dict) for key in data["keys"])):
                    raise ServiceUnavailableError("Invalid authentication keys.", code="auth-upstream-error")
                self._jwks_cache = (time.monotonic(), data)
                return data
            except (httpx.HTTPError, ValueError) as exc:
                logger.warning("privy_jwks_fetch_failed", error_type=type(exc).__name__)
                raise ServiceUnavailableError("Unable to reach authentication keys.", code="auth-upstream-error") from exc
            finally:
                if should_close:
                    await client.aclose()

    async def verify_access_token(self, token: str) -> str:
        """Verify Privy JWT signature, issuer, audience, and expiry; return Privy DID."""
        if not self._settings.privy_app_id:
            raise ServiceUnavailableError("Privy authentication is not configured.", code="auth-not-configured")

        if len(token) > _MAX_TOKEN_LENGTH:
            raise UnauthorizedError("Invalid access token.")
        try:
            header = jwt.get_unverified_header(token)
        except jwt.InvalidTokenError as exc:
            raise UnauthorizedError("Invalid access token header.") from exc

        if header.get("alg") != "ES256":
            raise UnauthorizedError("Invalid access token algorithm.")
        kid = header.get("kid")
        if kid is not None and (not isinstance(kid, str) or len(kid) > 256):
            raise UnauthorizedError("Invalid signing key identifier.")
        jwks = await self._get_jwks()
        keys = jwks.get("keys", [])
        matching = [k for k in keys if not kid or k.get("kid") == kid]
        if not matching:
            jwks = await self._get_jwks(force_refresh=True)
            matching = [k for k in jwks.get("keys", []) if not kid or k.get("kid") == kid]
        if not matching:
            raise UnauthorizedError("Unknown signing key.")

        try:
            public_key = jwt.PyJWK(matching[0]).key
        except (jwt.PyJWTError, ValueError, TypeError) as exc:
            raise ServiceUnavailableError("Invalid authentication keys.", code="auth-upstream-error") from exc
        try:
            claims = jwt.decode(
                token,
                key=public_key,
                algorithms=["ES256"],
                audience=self._settings.privy_app_id,
                issuer="privy.io",
                leeway=30,
                options={"require": ["sub", "exp", "iss", "aud"]},
            )
        except jwt.ExpiredSignatureError as exc:
            raise UnauthorizedError("Session expired. Sign in again.") from exc
        except jwt.InvalidTokenError as exc:
            raise UnauthorizedError("Invalid access token.") from exc

        privy_did = claims.get("sub")
        if not isinstance(privy_did, str) or not privy_did.startswith("did:privy:"):
            raise UnauthorizedError("Invalid subject claim.")
        return privy_did

    async def resolve_user_wallets(
        self, privy_did: str, *, force_refresh: bool = False,
    ) -> tuple[str | None, tuple[tuple[str, str], ...]]:
        """Fetch verified wallets for a Privy DID from Privy's server API."""
        now = time.monotonic()
        cached = self._user_cache.get(privy_did)
        if not force_refresh and cached is not None and now - cached[0] < _USER_CACHE_TTL_SECONDS:
            self._user_cache.move_to_end(privy_did)
            return cached[1]
        # Never fall back to an old ownership result after a forced refresh
        # fails or the identity provider removes the user.
        self._user_cache.pop(privy_did, None)

        app_id = self._settings.privy_app_id
        app_secret = self._settings.privy_app_secret.get_secret_value() if self._settings.privy_app_secret else None
        if not app_id or not app_secret:
            raise ServiceUnavailableError("Privy server credentials are not configured.", code="auth-not-configured")

        client, should_close = await self._client()
        try:
            resp = await client.get(
                f"https://auth.privy.io/api/v1/users/{quote(privy_did, safe=':')}",
                auth=(app_id, app_secret),
                headers={"privy-app-id": app_id},
            )
            if resp.status_code == 404:
                raise UnauthorizedError("User not found in identity provider.")
            resp.raise_for_status()
            payload = resp.json()
            if (not isinstance(payload, dict) or payload.get("id") != privy_did
                    or not isinstance(payload.get("linked_accounts"), list)
                    or not all(isinstance(account, dict) for account in payload["linked_accounts"])):
                raise ServiceUnavailableError("Invalid identity provider response.", code="privy-upstream-error")
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("privy_user_lookup_failed", error_type=type(exc).__name__)
            raise ServiceUnavailableError("Unable to verify wallet ownership.", code="privy-upstream-error") from exc
        finally:
            if should_close:
                await client.aclose()

        email: str | None = None
        wallets: list[tuple[str, str]] = []
        for account in payload.get("linked_accounts", []):
            acc_type = account.get("type")
            if acc_type in ("email", "google_oauth") and not email:
                email = account.get("address") or account.get("email")
            elif acc_type == "smart_wallet" and isinstance(account.get("address"), str):
                addr = account["address"]
                if ADDRESS_RE.match(addr):
                    wallets.insert(0, (normalize_address(addr), "smart_wallet"))
            elif acc_type == "wallet" and isinstance(account.get("address"), str):
                addr = account["address"]
                if ADDRESS_RE.match(addr):
                    w_type = "embedded_eoa" if account.get("wallet_client_type") == "privy" else "external"
                    wallets.append((normalize_address(addr), w_type))

        deduped: list[tuple[str, str]] = []
        seen: set[str] = set()
        for addr, w_type in wallets:
            if addr not in seen:
                seen.add(addr)
                deduped.append((addr, w_type))

        result = (email, tuple(deduped))
        self._user_cache[privy_did] = (time.monotonic(), result)
        self._user_cache.move_to_end(privy_did)
        while len(self._user_cache) > _USER_CACHE_MAX_ENTRIES:
            self._user_cache.popitem(last=False)
        return result

    async def authenticate(self, token: str, *, force_wallet_refresh: bool = False) -> AuthenticatedIdentity:
        """Verify JWT and resolve verified wallets."""
        privy_did = await self.verify_access_token(token)
        email, wallets = await self.resolve_user_wallets(privy_did, force_refresh=force_wallet_refresh)
        if not wallets:
            raise ForbiddenError("No verified wallet linked to this account.", code="no-verified-wallet")
        return AuthenticatedIdentity(privy_did=privy_did, email=email, wallets=wallets)
