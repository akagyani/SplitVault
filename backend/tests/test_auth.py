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
