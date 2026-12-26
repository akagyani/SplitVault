"""End-to-end workflow, indexer recovery, and security audit tests."""

from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

from eth_account import Account
import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_auth_service, get_contract_service
from app.core.config import Settings, get_settings
from app.db.session import get_db_session
from app.main import create_app
from app.models.operations import IndexedEvent, IndexerCursor
from app.models.vault import Mandate, Pool, PoolContribution, Transfer
from app.repositories.vault_repo import VaultRepository
from app.services.auth.privy_service import AuthenticatedIdentity
from app.workers.indexer import IndexerRecoveryRequired, index_once


async def test_e2e_multi_user_pools_transfers_mandates_and_recovery(
    db_session: AsyncSession, test_settings: Settings
) -> None:
    alice = "0x1111111111111111111111111111111111111111"
    bob = "0x2222222222222222222222222222222222222222"
    vendor = "0x3333333333333333333333333333333333333333"
    bhash = "0x" + "e" * 64

    # Simulate event stream across multiple users, pools, transfers, mandates
    events_batch_1 = {
        "GroupPoolEscrow": [
            {
                "event_name": "PoolCreated",
                "block_number": 100,
                "block_hash": bhash,
                "tx_hash": "0x" + "1" * 64,
                "log_index": 0,
                "args": {
                    "poolId": 1,
                    "creator": alice,
                    "vendor": vendor,
                    "title": "Trip",
                    "targetAmount": 100_000_000,
                    "expectedParticipants": 2,
                    "deadline": 1800000000,
                },
            },
            {
                "event_name": "PoolCreated",
                "block_number": 100,
                "block_hash": bhash,
                "tx_hash": "0x" + "2" * 64,
                "log_index": 1,
                "args": {
                    "poolId": 2,
                    "creator": bob,
                    "vendor": vendor,
                    "title": "Cancelled Pool",
                    "targetAmount": 50_000_000,
                    "expectedParticipants": 2,
                    "deadline": 1800000000,
                },
            },
            {
                "event_name": "Contributed",
                "block_number": 101,
                "block_hash": bhash,
                "tx_hash": "0x" + "3" * 64,
                "log_index": 0,
                "args": {
                    "poolId": 1,
                    "contributor": alice,
                    "amount": 50_000_000,
                    "contributorTotal": 50_000_000,
                    "totalDeposited": 50_000_000,
                    "participantCount": 1,
                },
            },
            {
                "event_name": "Contributed",
                "block_number": 101,
                "block_hash": bhash,
                "tx_hash": "0x" + "4" * 64,
                "log_index": 1,
                "args": {
                    "poolId": 1,
                    "contributor": bob,
                    "amount": 50_000_000,
                    "contributorTotal": 50_000_000,
                    "totalDeposited": 100_000_000,
                    "participantCount": 2,
                },
            },
            {
                "event_name": "PoolSettled",
                "block_number": 101,
                "block_hash": bhash,
                "tx_hash": "0x" + "4" * 64,
                "log_index": 2,
                "args": {"poolId": 1, "vendor": vendor, "amountPaid": 100_000_000, "participantCount": 2, "settledAt": 1700000010},
            },
            {
                "event_name": "PoolCancelled",
                "block_number": 102,
                "block_hash": bhash,
                "tx_hash": "0x" + "5" * 64,
                "log_index": 0,
                "args": {"poolId": 2, "creator": bob, "totalDeposited": 0, "participantCount": 0, "cancelledAt": 1700000020},
            },
        ],
        "ReversibleTransfer": [
            {
                "event_name": "TransferInitiated",
                "block_number": 103,
                "block_hash": bhash,
                "tx_hash": "0x" + "6" * 64,
                "log_index": 0,
                "args": {
                    "transferId": 1,
                    "sender": alice,
                    "recipient": bob,
                    "amount": 20_000_000,
                    "note": "Undoable",
                    "createdAt": 1700000000,
                    "unlockTime": 1700000600,
                },
            },
            {
                "event_name": "TransferCancelled",
                "block_number": 104,
                "block_hash": bhash,
                "tx_hash": "0x" + "7" * 64,
                "log_index": 0,
                "args": {"transferId": 1, "sender": alice, "recipient": bob, "amount": 20_000_000, "cancelledAt": 1700000100},
            },
            {
                "event_name": "TransferInitiated",
                "block_number": 105,
                "block_hash": bhash,
                "tx_hash": "0x" + "8" * 64,
                "log_index": 0,
                "args": {
                    "transferId": 2,
                    "sender": bob,
                    "recipient": alice,
                    "amount": 30_000_000,
                    "note": "Confirmed",
                    "createdAt": 1700000000,
                    "unlockTime": 1700000600,
                },
            },
            {
                "event_name": "TransferFinalized",
                "block_number": 106,
                "block_hash": bhash,
                "tx_hash": "0x" + "9" * 64,
                "log_index": 0,
                "args": {
                    "transferId": 2,
                    "sender": bob,
                    "recipient": alice,
                    "amount": 30_000_000,
                    "finalizedBy": bob,
                    "finalizedEarly": True,
                    "finalizedAt": 1700000200,
                },
            },
        ],
        "RecurringAllowance": [
            {
                "event_name": "MandateCreated",
                "block_number": 107,
                "block_hash": bhash,
                "tx_hash": "0x" + "a" * 64,
                "log_index": 0,
                "args": {
                    "mandateId": 1,
                    "payer": alice,
                    "payee": vendor,
                    "label": "Gym",
                    "maxAmountPerPeriod": 15_000_000,
                    "periodSeconds": 2592000,
                    "createdAt": 1700000000,
                },
            },
            {
                "event_name": "MandateCharged",
                "block_number": 108,
                "block_hash": bhash,
                "tx_hash": "0x" + "b" * 64,
                "log_index": 0,
                "args": {
                    "mandateId": 1,
                    "payer": alice,
                    "payee": vendor,
                    "amount": 15_000_000,
                    "totalCharged": 15_000_000,
                    "chargedAt": 1700000050,
                    "nextChargeAt": 1702592050,
                },
            },
            {
                "event_name": "MandateRevoked",
                "block_number": 109,
                "block_hash": bhash,
                "tx_hash": "0x" + "c" * 64,
                "log_index": 0,
                "args": {"mandateId": 1, "payer": alice, "payee": vendor, "totalCharged": 15_000_000, "revokedAt": 1700000090},
            },
        ],
    }

    contracts = MagicMock()
    contracts.get_latest_block = AsyncMock(return_value=(120, bhash))
    contracts.get_block_hash = AsyncMock(return_value=bhash)
    contracts.get_contract_events = AsyncMock(side_effect=lambda name, *_args: events_batch_1.get(name, []))

    repo = VaultRepository(db_session)
    await index_once(test_settings, contracts, repo=repo)

    # Verify DB consistency across all entities
    p1 = await db_session.get(Pool, 1)
    p2 = await db_session.get(Pool, 2)
    assert p1 is not None and p1.settled is True and p1.total_deposited == Decimal(100_000_000)
    assert p2 is not None and p2.cancelled is True

    t1 = await db_session.get(Transfer, 1)
    t2 = await db_session.get(Transfer, 2)
    assert t1 is not None and t1.status == 2  # cancelled
    assert t2 is not None and t2.status == 1 and t2.finalized_early is True

    m1 = await db_session.get(Mandate, 1)
    assert m1 is not None and m1.active is False and m1.total_charged == Decimal(15_000_000)

    # Simulate a previously committed block hash changing (reorg).
    bad_hash = "0x" + "0" * 64
    cursor = await repo.get_cursor(test_settings.group_pool_address)
    assert cursor is not None
    cursor.last_block_hash = bad_hash
    await db_session.commit()

    # The next tick fails closed without deleting prior ledger/projections.
    with pytest.raises(IndexerRecoveryRequired, match="Checkpoint changed"):
        await index_once(test_settings, contracts, repo=repo)
    all_events = (await db_session.execute(select(IndexedEvent))).scalars().all()
    assert len(all_events) == 13


async def test_security_audit_sql_injection_cors_and_error_redaction(
    db_session: AsyncSession, test_settings: Settings
) -> None:
    alice = "0x1111111111111111111111111111111111111111"
    merchant_acct = Account.create()
    test_settings.demo_merchant_private_key = SecretStr(merchant_acct.key.hex())

    mock_auth = MagicMock()
    mock_auth.authenticate = AsyncMock(
        return_value=AuthenticatedIdentity(privy_did="did:privy:alice", email=None, wallets=((alice, "smart_wallet"),))
    )
    mock_contracts = MagicMock()
    mock_contracts.get_latest_block = AsyncMock(return_value=(100, "0x" + "f" * 64))

    app = create_app(test_settings)
    app.dependency_overrides[get_db_session] = lambda: db_session
    app.dependency_overrides[get_settings] = lambda: test_settings
    app.dependency_overrides[get_auth_service] = lambda: mock_auth
    app.dependency_overrides[get_contract_service] = lambda: mock_contracts

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        # 1. SQL injection attempt in query param is rejected cleanly (400 bad-request, no SQL leak)
        sqli = await client.get(
            "/api/v1/transfers?role=sender' OR 1=1--",
            headers={"Authorization": "Bearer valid.jwt"},
        )
        assert sqli.status_code == 400
        assert sqli.json()["code"] == "bad-request"
        assert "sqlite" not in sqli.text.lower() and "select" not in sqli.text.lower()

        # 2. CORS allows configured origin only
        preflight = await client.options(
            "/api/v1/pools",
            headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
        )
        assert preflight.headers.get("access-control-allow-origin") == "http://localhost:3000"

        # 3. Public health endpoint never exposes secrets
        health = await client.get("/api/v1/health")
        assert merchant_acct.key.hex() not in health.text
        assert "test_internal_service_key" not in health.text
