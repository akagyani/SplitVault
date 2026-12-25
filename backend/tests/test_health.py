"""Deployment probes are independent of external RPC availability."""

from unittest.mock import AsyncMock, MagicMock

import httpx

from app.api.dependencies import get_contract_service, get_vault_repo
from app.main import create_app


async def test_liveness_needs_no_database_or_rpc() -> None:
    app = create_app()

    def unavailable():
        raise AssertionError("Liveness must not resolve this dependency")

    app.dependency_overrides[get_vault_repo] = unavailable
    app.dependency_overrides[get_contract_service] = unavailable
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.get("/api/v1/livez")
    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert response.headers["cache-control"] == "no-store"


async def test_readiness_checks_database_without_rpc_and_hides_errors() -> None:
    app = create_app()
    repo = MagicMock()
    repo.session.execute = AsyncMock()
    app.dependency_overrides[get_vault_repo] = lambda: repo

    def unavailable_rpc():
        raise AssertionError("Readiness must not resolve RPC service")

    app.dependency_overrides[get_contract_service] = unavailable_rpc
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        ready = await client.get("/api/v1/readyz")
        assert ready.status_code == 200
        assert ready.json() == {"ok": True}
        repo.session.execute.assert_awaited_once()

        repo.session.execute.side_effect = RuntimeError("private database details")
        failed = await client.get("/api/v1/readyz")
        assert failed.status_code == 503
        assert failed.json() == {"ok": False}
        assert failed.headers["cache-control"] == "no-store"
        assert "private database details" not in failed.text


async def test_readiness_returns_503_when_database_query_stalls() -> None:
    import asyncio

    app = create_app()
    repo = MagicMock()

    async def stalled_query(*_args):
        await asyncio.Event().wait()

    repo.session.execute = AsyncMock(side_effect=stalled_query)
    app.dependency_overrides[get_vault_repo] = lambda: repo

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        # The readiness handler must return before the outer safety timeout.
        response = await asyncio.wait_for(client.get("/api/v1/readyz"), timeout=5)
    assert response.status_code == 503
    assert response.json() == {"ok": False}
