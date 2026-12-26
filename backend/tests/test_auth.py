"""Authentication tests for Privy ES256 JWT verification and wallet resolution."""

import json
import time

from cryptography.hazmat.primitives.asymmetric import ec
import httpx
import jwt
import pytest
import respx

from app.core.config import Settings
from app.core.exceptions import ForbiddenError, UnauthorizedError
from app.services.auth.privy_service import PrivyAuthService


def _generate_es256_jwk_and_key():
    private_key = ec.generate_private_key(ec.SECP256R1())
    jwk_dict = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(private_key.public_key()))
    jwk_dict["kid"] = "privy-test-kid"
    jwk_dict["use"] = "sig"
    jwk_dict["alg"] = "ES256"
    return private_key, {"keys": [jwk_dict]}


@respx.mock
async def test_privy_authenticate_valid_jwt_and_wallets(test_settings: Settings) -> None:
    priv_key, jwks = _generate_es256_jwk_and_key()
    now = int(time.time())
    token = jwt.encode(
        {
            "sub": "did:privy:user123",
            "aud": test_settings.privy_app_id,
            "iss": "privy.io",
            "iat": now,
            "exp": now + 300,
        },
        priv_key,
        algorithm="ES256",
        headers={"kid": "privy-test-kid"},
    )

    respx.get(test_settings.effective_jwks_url).mock(return_value=httpx.Response(200, json=jwks))
    respx.get("https://auth.privy.io/api/v1/users/did:privy:user123").mock(
        return_value=httpx.Response(
            200,
            json={
                "id": "did:privy:user123",
                "linked_accounts": [
                    {"type": "email", "address": "alice@example.com"},
                    {"type": "wallet", "address": "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "wallet_client_type": "privy"},
                    {"type": "smart_wallet", "address": "0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"},
                ],
            },
        )
    )

    async with httpx.AsyncClient() as client:
        svc = PrivyAuthService(test_settings, http_client=client)
        identity = await svc.authenticate(token)

    assert identity.privy_did == "did:privy:user123"
    assert identity.email == "alice@example.com"
    assert identity.primary_wallet == "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    assert len(identity.wallets) == 2


@respx.mock
async def test_privy_rejects_expired_or_wrong_audience_token(test_settings: Settings) -> None:
    priv_key, jwks = _generate_es256_jwk_and_key()
    now = int(time.time())
    respx.get(test_settings.effective_jwks_url).mock(return_value=httpx.Response(200, json=jwks))

    expired_token = jwt.encode(
        {"sub": "did:privy:user123", "aud": test_settings.privy_app_id, "iss": "privy.io", "exp": now - 120},
        priv_key,
        algorithm="ES256",
        headers={"kid": "privy-test-kid"},
    )
    wrong_aud_token = jwt.encode(
        {"sub": "did:privy:user123", "aud": "wrong-app", "iss": "privy.io", "exp": now + 300},
        priv_key,
        algorithm="ES256",
        headers={"kid": "privy-test-kid"},
    )

    async with httpx.AsyncClient() as client:
        svc = PrivyAuthService(test_settings, http_client=client)
        with pytest.raises(UnauthorizedError):
            await svc.verify_access_token(expired_token)
        with pytest.raises(UnauthorizedError):
            await svc.verify_access_token(wrong_aud_token)


@respx.mock
async def test_privy_rejects_user_without_verified_wallet(test_settings: Settings) -> None:
    priv_key, jwks = _generate_es256_jwk_and_key()
    now = int(time.time())
    token = jwt.encode(
        {"sub": "did:privy:nowallet", "aud": test_settings.privy_app_id, "iss": "privy.io", "exp": now + 300},
        priv_key,
        algorithm="ES256",
        headers={"kid": "privy-test-kid"},
    )
    respx.get(test_settings.effective_jwks_url).mock(return_value=httpx.Response(200, json=jwks))
    respx.get("https://auth.privy.io/api/v1/users/did:privy:nowallet").mock(
        return_value=httpx.Response(200, json={"id": "did:privy:nowallet", "linked_accounts": []})
    )

    async with httpx.AsyncClient() as client:
        svc = PrivyAuthService(test_settings, http_client=client)
        with pytest.raises(ForbiddenError):
            await svc.authenticate(token)


def _token(key, settings, *, did="did:privy:user123", kid="privy-test-kid"):
    return jwt.encode(
        {"sub": did, "aud": settings.privy_app_id, "iss": "privy.io", "exp": int(time.time()) + 300},
        key, algorithm="ES256", headers={"kid": kid},
    )


@respx.mock
async def test_sensitive_auth_refreshes_wallets_and_rejects_unlinked_wallet(test_settings):
    key, jwks = _generate_es256_jwk_and_key()
    token = _token(key, test_settings)
    respx.get(test_settings.effective_jwks_url).mock(return_value=httpx.Response(200, json=jwks))
    lookup = respx.get("https://auth.privy.io/api/v1/users/did:privy:user123").mock(
        return_value=httpx.Response(200, json={
            "id": "did:privy:user123",
            "linked_accounts": [{"type": "wallet", "address": "0x" + "1" * 40}],
        })
    )
    async with httpx.AsyncClient() as client:
        svc = PrivyAuthService(test_settings, http_client=client)
        assert (await svc.authenticate(token)).primary_wallet == "0x" + "1" * 40
        assert (await svc.authenticate(token)).primary_wallet == "0x" + "1" * 40
        assert lookup.call_count == 1

        lookup.mock(return_value=httpx.Response(200, json={"id": "did:privy:user123", "linked_accounts": []}))
        with pytest.raises(ForbiddenError):
            await svc.authenticate(token, force_wallet_refresh=True)
        with pytest.raises(ForbiddenError):
            await svc.authenticate(token)
        assert lookup.call_count == 2


@respx.mock
async def test_auth_refresh_does_not_fall_back_after_upstream_failure(test_settings):
    from app.core.exceptions import ServiceUnavailableError

    key, jwks = _generate_es256_jwk_and_key()
    token = _token(key, test_settings)
    respx.get(test_settings.effective_jwks_url).mock(return_value=httpx.Response(200, json=jwks))
    lookup = respx.get("https://auth.privy.io/api/v1/users/did:privy:user123").mock(
        return_value=httpx.Response(200, json={
            "id": "did:privy:user123",
            "linked_accounts": [{"type": "wallet", "address": "0x" + "1" * 40}],
        })
    )
    async with httpx.AsyncClient() as client:
        svc = PrivyAuthService(test_settings, http_client=client)
        await svc.authenticate(token)
        lookup.mock(return_value=httpx.Response(503))
        with pytest.raises(ServiceUnavailableError):
            await svc.authenticate(token, force_wallet_refresh=True)
        with pytest.raises(ServiceUnavailableError):
            await svc.authenticate(token)


@respx.mock
async def test_unknown_key_refresh_is_bounded(test_settings):
    import asyncio

    key, jwks = _generate_es256_jwk_and_key()
    route = respx.get(test_settings.effective_jwks_url).mock(return_value=httpx.Response(200, json=jwks))
    async with httpx.AsyncClient() as client:
        svc = PrivyAuthService(test_settings, http_client=client)
        assert await svc.verify_access_token(_token(key, test_settings)) == "did:privy:user123"

        async def attempt(i):
            with pytest.raises(UnauthorizedError):
                await svc.verify_access_token(_token(key, test_settings, kid=f"unknown-{i}"))

        await asyncio.gather(*(attempt(i) for i in range(12)))
        assert route.call_count == 2  # initial fetch and one forced refresh
        assert await svc.verify_access_token(_token(key, test_settings)) == "did:privy:user123"


@respx.mock
async def test_wallet_cache_is_bounded_and_expires(test_settings, monkeypatch):
    from app.services.auth import privy_service

    monkeypatch.setattr(privy_service, "_USER_CACHE_MAX_ENTRIES", 2)
    monkeypatch.setattr(privy_service, "_USER_CACHE_TTL_SECONDS", 0.01)
    route = respx.get(url__regex=r"https://auth\.privy\.io/api/v1/users/did:privy:user[0-9]+").mock(
        side_effect=lambda request: httpx.Response(200, json={
            "id": request.url.path.split("/")[-1],
            "linked_accounts": [{"type": "wallet", "address": "0x" + "1" * 40}],
        })
    )
    async with httpx.AsyncClient() as client:
        svc = PrivyAuthService(test_settings, http_client=client)
        for i in range(3):
            await svc.resolve_user_wallets(f"did:privy:user{i}")
        assert len(svc._user_cache) == 2
        assert "did:privy:user0" not in svc._user_cache
        import asyncio
        await asyncio.sleep(0.02)
        await svc.resolve_user_wallets("did:privy:user2")
        assert route.call_count == 4


async def test_sensitive_dependencies_require_fresh_wallet_resolution(test_settings):
    from unittest.mock import AsyncMock, MagicMock
    from starlette.requests import Request
    from app.api.dependencies import get_current_identity, get_merchant_caller
    from app.services.auth.privy_service import AuthenticatedIdentity

    identity = AuthenticatedIdentity("did:privy:alice", None, (("0x" + "1" * 40, "external"),))
    auth = MagicMock()
    auth.authenticate = AsyncMock(return_value=identity)
    repo = MagicMock()
    repo.sync_user_with_wallets = AsyncMock()
    for method in ("GET", "POST"):
        request = Request({"type": "http", "method": method})
        await get_current_identity(request, "Bearer token", auth, repo)
    auth.authenticate.assert_any_await("token")
    auth.authenticate.assert_awaited_with("token", force_wallet_refresh=True)
    await get_merchant_caller("Bearer token", None, test_settings, auth, repo)
    auth.authenticate.assert_awaited_with("token", force_wallet_refresh=True)
