"""API integration tests for SplitVault FastAPI endpoints."""

from collections.abc import AsyncIterator
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

from eth_account import Account
import httpx
from pydantic import SecretStr
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_auth_service, get_contract_service
from app.core.config import Settings, get_settings
from app.core.exceptions import UnauthorizedError
from app.db.session import get_db_session
from app.main import create_app
from app.models.operations import MerchantChargeJob
from app.models.vault import Mandate, Pool, PoolContribution, Transfer
from app.services.auth.privy_service import AuthenticatedIdentity
from app.services.blockchain.contracts import SignedMerchantCharge


@pytest.fixture
async def api_client(db_session: AsyncSession, test_settings: Settings) -> AsyncIterator[httpx.AsyncClient]:
    merchant_acct = Account.create()
    test_settings.demo_merchant_private_key = SecretStr(merchant_acct.key.hex())

    alice_addr = "0x1111111111111111111111111111111111111111"
    identity = AuthenticatedIdentity(
        privy_did="did:privy:alice",
        email="alice@splitvault.app",
        wallets=((alice_addr, "smart_wallet"),),
    )

    other_identity = AuthenticatedIdentity(
        privy_did="did:privy:bob",
        email=None,
        wallets=(("0x2222222222222222222222222222222222222222", "smart_wallet"),),
    )

    async def authenticate(token: str, *, force_wallet_refresh: bool = False) -> AuthenticatedIdentity:
        if token == "valid.jwt.token":
            return identity
        if token == "other.jwt.token":
            return other_identity
        raise UnauthorizedError("Invalid access token.")

    mock_auth = MagicMock()
    mock_auth.authenticate = AsyncMock(side_effect=authenticate)

    mock_contracts = MagicMock()
    mock_contracts.get_latest_block = AsyncMock(return_value=(12345, "0x" + "f" * 64))
    mock_contracts.verify_splitvault_transaction = AsyncMock(return_value=True)
    mock_contracts.get_usdc_allowance = AsyncMock(return_value=100_000_000)
    mock_contracts.get_usdc_balance = AsyncMock(return_value=100_000_000)
    mock_contracts.get_mandate = AsyncMock(
        return_value={
            "id": 7,
            "payer": alice_addr,
            "payee": merchant_acct.address.lower(),
            "label": "Gym",
            "max_amount_per_period": 15_000_000,
            "period_seconds": 2592000,
            "last_charged_at": 0,
            "total_charged": 0,
            "active": True,
        }
    )
    mock_contracts.prepare_merchant_charge = AsyncMock(
        return_value=SignedMerchantCharge("0x" + "c" * 64, 1, b"test-signed-bytes")
    )
    mock_contracts.broadcast_merchant_charge = AsyncMock()
    mock_contracts.wait_merchant_charge_confirmation = AsyncMock(
        return_value={"tx_hash": "0x" + "c" * 64, "block_number": 12346, "charged_at": 1700000000, "amount": 15_000_000}
    )

    app = create_app()

    async def _override_db() -> AsyncIterator[AsyncSession]:
        yield db_session

    app.dependency_overrides[get_db_session] = _override_db
    app.dependency_overrides[get_settings] = lambda: test_settings
    app.dependency_overrides[get_auth_service] = lambda: mock_auth
    app.dependency_overrides[get_contract_service] = lambda: mock_contracts

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def test_api_end_to_end_flows(api_client: httpx.AsyncClient, db_session: AsyncSession) -> None:
    alice = "0x1111111111111111111111111111111111111111"
    bob = "0x2222222222222222222222222222222222222222"
    tx = "0x" + "a" * 64

    # 1. Health
    h = await api_client.get("/api/v1/health")
    assert h.status_code == 200
    assert h.json()["ok"] is True
    assert h.json()["chainId"] == 84532

    # 2. Auth session requires Bearer token
    assert (await api_client.post("/api/v1/auth/session")).status_code == 401
    s = await api_client.post("/api/v1/auth/session", headers={"Authorization": "Bearer valid.jwt.token"})
    assert s.status_code == 200
    assert s.json()["primaryWallet"] == alice

    # Seed indexed rows
    db_session.add(
        Pool(
            id=1,
            chain_id=84532,
            contract_address="0x2222222222222222222222222222222222222222",
            creator_address=alice,
            vendor_address=bob,
            title="Dinner",
            target_amount=Decimal(100_000_000),
            total_deposited=Decimal(40_000_000),
            total_refunded=Decimal(0),
            deadline_unix=1800000000,
            expected_participants=2,
            participant_count=1,
            settled=False,
            cancelled=False,
            created_tx_hash=tx,
            created_block=10,
        )
    )
    db_session.add(
        PoolContribution(
            pool_id=1,
            contributor_address=alice,
            chain_id=84532,
            contract_address="0x2222222222222222222222222222222222222222",
            amount=Decimal(40_000_000),
            refunded_amount=Decimal(0),
            last_tx_hash=tx,
        )
    )
    db_session.add(
        Transfer(
            id=2,
            chain_id=84532,
            contract_address="0x3333333333333333333333333333333333333333",
            sender_address=alice,
            recipient_address=bob,
            amount=Decimal(20_000_000),
            note="Coffee",
            created_at_unix=1700000000,
            unlock_time_unix=1700000600,
            status=0,
            initiated_tx_hash=tx,
            created_block=11,
        )
    )
    db_session.add(
        Mandate(
            id=7,
            chain_id=84532,
            contract_address="0x4444444444444444444444444444444444444444",
            payer_address=alice,
            payee_address=bob,
            label="Gym",
            max_amount_per_period=Decimal(15_000_000),
            period_seconds=2592000,
            last_charged_at_unix=0,
            next_charge_at_unix=0,
            total_charged=Decimal(0),
            active=True,
            created_tx_hash=tx,
            created_block=12,
        )
    )
    await db_session.commit()

    # 3. Pools (with and without auth)
    p = await api_client.get("/api/v1/pools", headers={"Authorization": "Bearer valid.jwt.token"})
    assert p.status_code == 200
    assert p.json()["pools"][0]["myContribution"] == "40000000"

    # 4. Transfers & Mandates
    t = await api_client.get("/api/v1/transfers", headers={"Authorization": "Bearer valid.jwt.token"})
    assert t.status_code == 200
    assert t.json()["transfers"][0]["amount"] == "20000000"

    m = await api_client.get("/api/v1/mandates", headers={"Authorization": "Bearer valid.jwt.token"})
    assert m.status_code == 200
    assert m.json()["mandates"][0]["label"] == "Gym"

    # 5. Receipts create & list
    rc = await api_client.post(
        "/api/v1/receipts",
        headers={"Authorization": "Bearer valid.jwt.token"},
        json={
            "kind": "pool",
            "refId": "1",
            "event": "contributed",
            "title": "Dinner",
            "summary": "Paid $40",
            "amount": "40000000",
            "direction": "out",
            "statusLabel": "Paid",
            "tone": "success",
            "at": 1700000000,
            "hash": tx,
        },
    )
    assert rc.status_code == 201
    rl = await api_client.get("/api/v1/receipts", headers={"Authorization": "Bearer valid.jwt.token"})
    assert rl.status_code == 200
    assert len(rl.json()["receipts"]) == 1

    # 6. Merchant charge (both internal adapter and idempotency)
    mc = await api_client.post(
        "/api/v1/merchant/charge",
        headers={
            "X-Internal-Service-Key": "test_internal_service_key",
            "Authorization": "Bearer valid.jwt.token",
            "Idempotency-Key": "idem-charge-1",
        },
        json={"mandateId": "7"},
    )
    assert mc.status_code == 200
    assert mc.json()["hash"] == "0x" + "c" * 64

    # Idempotency conflict on different payload
    mc_conflict = await api_client.post(
        "/api/v1/merchant/charge",
        headers={
            "X-Internal-Service-Key": "test_internal_service_key",
            "Authorization": "Bearer valid.jwt.token",
            "Idempotency-Key": "idem-charge-1",
        },
        json={"mandateId": "8"},
    )
    assert mc_conflict.status_code == 409

@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"X-Internal-Service-Key": "test_internal_service_key"},
        {"Authorization": "Basic invalid", "X-Internal-Service-Key": "test_internal_service_key"},
        {"Authorization": "Bearer invalid.jwt", "X-Internal-Service-Key": "test_internal_service_key"},
    ],
)
async def test_merchant_charge_requires_authenticated_user(
    api_client: httpx.AsyncClient, db_session: AsyncSession, headers: dict[str, str]
) -> None:
    response = await api_client.post(
        "/api/v1/merchant/charge", headers=headers, json={"mandateId": "7"}
    )
    assert response.status_code == 401
    assert not (await db_session.execute(select(MerchantChargeJob))).scalars().all()


async def test_merchant_charge_rejects_other_wallet_even_with_cached_key(
    api_client: httpx.AsyncClient, db_session: AsyncSession
) -> None:
    common = {"X-Internal-Service-Key": "test_internal_service_key", "Idempotency-Key": "owner-only"}
    owner = await api_client.post(
        "/api/v1/merchant/charge",
        headers={**common, "Authorization": "Bearer valid.jwt.token"},
        json={"mandateId": "7"},
    )
    assert owner.status_code == 200

    other = await api_client.post(
        "/api/v1/merchant/charge",
        headers={**common, "Authorization": "Bearer other.jwt.token"},
        json={"mandateId": "7"},
    )
    assert other.status_code == 403
    assert len((await db_session.execute(select(MerchantChargeJob))).scalars().all()) == 1


async def test_merchant_charge_rejects_oversized_idempotency_key(
    api_client: httpx.AsyncClient, db_session: AsyncSession
) -> None:
    response = await api_client.post(
        "/api/v1/merchant/charge",
        headers={"Authorization": "Bearer valid.jwt.token", "Idempotency-Key": "a" * 129},
        json={"mandateId": "7"},
    )
    assert response.status_code == 400
    assert not (await db_session.execute(select(MerchantChargeJob))).scalars().all()
