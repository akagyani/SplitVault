"""Rate admission, request body limits and bounded input regressions."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from pydantic import ValidationError

from app.api.dependencies import get_auth_service, get_identity_repo, get_vault_repo
from app.core import api_guard
from app.core.api_guard import APIGuardMiddleware, FixedWindowLimiter, peer_key
from app.core.request_logging import RequestLoggingMiddleware
from structlog.testing import capture_logs
from structlog.contextvars import merge_contextvars
from app.core.exceptions import RateLimitError, UnauthorizedError
from app.main import create_app
from app.schemas.vault import MerchantChargeRequest, ReceiptCreateRequest, ReceiptDetailDto


def test_limiter_global_peer_sensitive_and_reset(test_settings) -> None:
    settings = test_settings.model_copy(update={
        "api_rate_peer_per_minute": 3, "api_rate_sensitive_per_minute": 1,
        "api_rate_global_per_minute": 4, "api_rate_max_peers": 2,
    })
    now = [10.0]
    limiter = FixedWindowLimiter(settings, clock=lambda: now[0])

    assert limiter.admit("one", sensitive=True) is None
    assert limiter.admit("one", sensitive=True) == 50
    assert limiter.admit("one", sensitive=False) is None
    assert limiter.admit("one", sensitive=False) is None
    assert limiter.admit("one", sensitive=False) == 50
    assert limiter.admit("two", sensitive=False) is None
    assert limiter.admit("three", sensitive=False) == 50

    now[0] = 60.0
    assert limiter.admit("one", sensitive=True) is None
    assert limiter.admit("three", sensitive=False) is None


def test_peer_capacity_does_not_evict_active_buckets(test_settings) -> None:
    settings = test_settings.model_copy(update={
        "api_rate_peer_per_minute": 1, "api_rate_max_peers": 2,
    })
    now = [20.0]
    limiter = FixedWindowLimiter(settings, clock=lambda: now[0])
    assert limiter.admit("one", sensitive=False) is None
    assert limiter.admit("two", sensitive=False) is None
    assert limiter.admit("three", sensitive=False) == 40
    assert limiter.admit("one", sensitive=False) == 40
    now[0] = 60
    assert limiter.admit("three", sensitive=False) is None


def test_limiter_reservations_are_atomic(test_settings) -> None:
    settings = test_settings.model_copy(update={"api_rate_peer_per_minute": 10})
    limiter = FixedWindowLimiter(settings, clock=lambda: 1.0)
    with ThreadPoolExecutor(max_workers=8) as pool:
        admitted = list(pool.map(lambda _: limiter.admit("one", sensitive=False), range(60)))
    assert admitted.count(None) == 10
    assert admitted.count(59) == 50


def test_peer_keys_normalize_ipv6_and_ignore_forwarded_headers() -> None:
    assert peer_key({"client": ("192.0.2.8", 1234)}) == "192.0.2.8"
    assert peer_key({"client": ("::ffff:192.0.2.8", 1234)}) == "192.0.2.8"
    assert peer_key({"client": ("2001:db8:1:2::1", 1)}) == peer_key({"client": ("2001:db8:1:2::abcd", 2)})
    assert peer_key({"client": ("2001:db8:1:2::1", 1)}) != peer_key({"client": ("2001:db8:1:3::1", 2)})
    assert peer_key({"client": None, "headers": [(b"x-forwarded-for", b"192.0.2.8")]}) == "unknown"


async def test_http_limits_ignore_spoofed_forwarding_headers_and_keep_probes_live(test_settings, monkeypatch) -> None:
    monkeypatch.setattr(api_guard, "FixedWindowLimiter", lambda settings: FixedWindowLimiter(settings, clock=lambda: 10.0))
    settings = test_settings.model_copy(update={"api_rate_peer_per_minute": 2})
    app = create_app(settings)
    repo = MagicMock()
    repo.session.execute = AsyncMock()
    app.dependency_overrides[get_vault_repo] = lambda: repo

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("192.0.2.10", 1234)), base_url="http://test"
    ) as client:
        for _ in range(2):
            assert (await client.get("/")).status_code == 200
        blocked = await client.get("/", headers={
            "X-Forwarded-For": "192.0.2.11", "X-Real-IP": "192.0.2.11", "Origin": "http://localhost:3000",
        })
        assert blocked.status_code == 429
        assert blocked.json()["code"] == "rate-limited"
        assert 1 <= int(blocked.headers["retry-after"]) <= 60
        assert blocked.headers["cache-control"] == "no-store"
        assert blocked.headers["x-request-id"]
        assert "retry-after" in blocked.headers["access-control-expose-headers"].lower()
        assert (await client.get("/api/v1/livez")).status_code == 200
        assert (await client.get("/api/v1/readyz")).status_code == 200
        preflight = await client.options("/", headers={
            "Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET",
        })
        assert preflight.status_code == 200

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("192.0.2.11", 1234)), base_url="http://test"
    ) as client:
        assert (await client.get("/")).status_code == 200


async def test_sensitive_limit_blocks_before_privy_and_applies_to_failed_auth(test_settings, monkeypatch) -> None:
    monkeypatch.setattr(api_guard, "FixedWindowLimiter", lambda settings: FixedWindowLimiter(settings, clock=lambda: 10.0))
    settings = test_settings.model_copy(update={"api_rate_sensitive_per_minute": 1})
    app = create_app(settings)
    auth = MagicMock()
    auth.authenticate = AsyncMock(side_effect=UnauthorizedError())
    app.dependency_overrides[get_auth_service] = lambda: auth
    app.dependency_overrides[get_identity_repo] = lambda: MagicMock()

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.post("/api/v1/auth/session", headers={"Authorization": "Bearer fake"})).status_code == 401
        assert (await client.post("/api/v1/auth/session", headers={"Authorization": "Bearer another"})).status_code == 429
        assert (await client.get("/api/v1/health")).status_code == 429

    auth.authenticate.assert_awaited_once()


async def test_merchant_rate_limit_error_retains_retry_after_contract(test_settings) -> None:
    app = create_app(test_settings)

    @app.post("/test/exhausted-merchant")
    async def exhausted():
        raise RateLimitError()

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await client.post("/test/exhausted-merchant", headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 429
    assert response.json()["code"] == "rate-limited"
    assert response.headers["retry-after"] == "60"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-request-id"]


async def test_declared_and_chunked_oversized_bodies_rejected_before_handler(test_settings) -> None:
    settings = test_settings.model_copy(update={"api_max_body_bytes": 1024})
    app = create_app(settings)
    called = 0

    @app.post("/test/input")
    async def input_route(payload: dict):
        nonlocal called
        called += 1
        return payload

    async def chunks():
        yield b"x" * 700
        yield b"x" * 700

    async def valid_chunks():
        yield b'{"a":'
        yield b'1}'

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        large = await client.post("/test/input", content=b"x" * 1025)
        streamed = await client.post("/test/input", content=chunks())
        valid = await client.post("/test/input", content=valid_chunks(), headers={"Content-Type": "application/json"})
    for rejected in (large, streamed):
        assert rejected.status_code == 413
        assert rejected.json()["code"] == "payload-too-large"
        assert rejected.headers["cache-control"] == "no-store"
        assert rejected.headers["x-request-id"]
    assert valid.json() == {"a": 1}
    assert called == 1


async def test_slow_body_returns_408_before_handler(test_settings) -> None:
    settings = test_settings.model_copy(update={"api_body_timeout_seconds": 0.02})
    app = create_app(settings)

    @app.post("/test/slow")
    async def slow(payload: dict):
        raise AssertionError("Slow input must not reach the handler")

    async def stream():
        yield b'{"a":'
        await asyncio.Event().wait()

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        response = await asyncio.wait_for(client.post("/test/slow", content=stream()), timeout=2)
    assert response.status_code == 408
    assert response.json()["code"] == "request-timeout"


def test_uint256_boundaries() -> None:
    maximum = str(2**256 - 1)
    assert MerchantChargeRequest(mandateId=maximum, amount=maximum).amount == maximum
    for invalid in (str(2**256), "1" * 79, "1\n", "١", "-1"):
        with pytest.raises(ValidationError):
            MerchantChargeRequest(mandateId=invalid)
        with pytest.raises(ValidationError):
            MerchantChargeRequest(mandateId="1", amount=invalid)


def test_receipt_write_limits_do_not_break_legacy_read_details() -> None:
    base = {
        "kind": "pool", "event": "created", "title": "Dinner", "summary": "Pool created",
        "statusLabel": "success", "tone": "success", "at": 1,
    }
    assert ReceiptCreateRequest(**base, refId="1", details=[{"label": "Amount", "value": "1"}]).refId == "1"
    invalid_fields = (
        {"refId": "a" * 65},
        {"at": 2**63},
        {"details": [{"label": "a", "value": "b"}] * 33},
        {"details": [{"label": "a" * 129, "value": "b"}]},
        {"details": [{"label": "a", "value": "b" * 1025}]},
        {"amount": str(2**256)},
        {"hash": "0x" + "a" * 64 + "\n"},
    )
    for fields in invalid_fields:
        with pytest.raises(ValidationError):
            ReceiptCreateRequest(**(base | fields))
    assert ReceiptDetailDto(label="legacy", value="x" * 1025).value == "x" * 1025

async def test_disconnected_body_does_not_log_success(test_settings) -> None:
    app = AsyncMock()
    middleware = RequestLoggingMiddleware(APIGuardMiddleware(app, test_settings))
    receive = AsyncMock(return_value={"type": "http.disconnect"})
    send = AsyncMock()
    scope = {"type": "http", "method": "POST", "path": "/test", "headers": [], "client": ("192.0.2.1", 1)}
    with capture_logs(processors=[merge_contextvars]) as logs:
        await middleware(scope, receive, send)
    app.assert_not_awaited()
    send.assert_not_awaited()
    assert logs[-1]["outcome"] == "incomplete"
    assert logs[-1]["status_code"] is None
    assert logs[-1]["log_level"] == "warning"
