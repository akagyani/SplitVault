"""Regression coverage for HTTP correlation and privacy-safe logging."""

import asyncio
import json
import logging
from uuid import UUID

import httpx
import pytest
import structlog
from fastapi import Request
from structlog.contextvars import get_contextvars, merge_contextvars
from structlog.testing import capture_logs
from unittest.mock import AsyncMock

from app.core.exceptions import ServiceUnavailableError, UnauthorizedError
from app.core.logging import configure_logging, get_logger, redact_secrets
from app.core.request_logging import RequestLoggingMiddleware
from app.main import create_app
from app.services.auth.privy_service import PrivyAuthService
from app.workers import indexer


def completion(events: list[dict]) -> dict:
    rows = [event for event in events if event["event"] == "http_request_completed"]
    assert len(rows) == 1
    return rows[0]


async def test_request_id_cors_and_safe_route_logging(test_settings) -> None:
    app = create_app(test_settings)
    header_secret = "fake-auth-secret"
    query_secret = "fake-query-secret"
    untrusted_id = "fake-user-supplied-id"

    with capture_logs(processors=[merge_contextvars]) as logs:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.get(
                "/api/v1/livez",
                params={"secret": query_secret},
                headers={
                    "Origin": "http://localhost:3000",
                    "Authorization": f"Bearer {header_secret}",
                    "X-Request-ID": untrusted_id,
                },
            )

    assert response.status_code == 200
    request_id = response.headers["x-request-id"]
    assert UUID(request_id).version == 4
    assert request_id != untrusted_id
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "x-request-id" in response.headers["access-control-expose-headers"].lower()
    event = completion(logs)
    assert event["request_id"] == request_id
    assert event["method"] == "GET"
    assert event["route"] in {"/livez", "/api/v1/livez"}
    assert event["route_name"] == "liveness"
    assert event["status_code"] == 200
    assert event["duration_ms"] >= 0
    for secret in (header_secret, query_secret, untrusted_id):
        assert secret not in json.dumps(logs)
    assert "request_id" not in get_contextvars()


async def test_concurrent_requests_and_service_logs_are_correlated(test_settings) -> None:
    app = create_app(test_settings)
    arrivals = 0
    both_arrived = asyncio.Event()

    @app.get("/test/{identifier}")
    async def endpoint(identifier: str, request: Request):
        nonlocal arrivals
        before = get_contextvars()["request_id"]
        arrivals += 1
        if arrivals == 2:
            both_arrived.set()
        await asyncio.wait_for(both_arrived.wait(), timeout=2)
        get_logger("test.service").info("test_service_event")
        return {"before": before, "after": get_contextvars()["request_id"], "state": request.state.request_id}

    with capture_logs(processors=[merge_contextvars]) as logs:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            responses = await asyncio.gather(client.get("/test/private-one"), client.get("/test/private-two"))

    ids = [response.headers["x-request-id"] for response in responses]
    assert len(set(ids)) == 2
    for response, request_id in zip(responses, ids, strict=True):
        assert response.json() == {"before": request_id, "after": request_id, "state": request_id}

    request_events = [event for event in logs if event["event"] == "http_request_completed"]
    service_events = [event for event in logs if event["event"] == "test_service_event"]
    assert {event["request_id"] for event in request_events} == set(ids)
    assert {event["request_id"] for event in service_events} == set(ids)
    assert len(request_events) == len(service_events) == 2
    assert all(event["route"] == "/test/{identifier}" for event in request_events)
    assert "private-one" not in json.dumps(logs)
    assert "private-two" not in json.dumps(logs)
    assert "request_id" not in get_contextvars()


async def test_unexpected_error_is_safe_and_correlated(test_settings) -> None:
    app = create_app(test_settings)

    @app.get("/test/error")
    async def fail():
        raise RuntimeError("private database credential: fake-password")

    with capture_logs(processors=[merge_contextvars]) as logs:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.get("/test/error", headers={"Origin": "http://localhost:3000"})

    assert response.status_code == 500
    assert response.json() == {"error": "An unexpected error occurred.", "code": "internal-error"}
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
    event = completion(logs)
    assert event["status_code"] == 500
    assert event["outcome"] == "failed"
    assert event["error_type"] == "RuntimeError"
    assert event["log_level"] == "error"
    assert event["request_id"] == response.headers["x-request-id"]
    assert "fake-password" not in json.dumps(logs)
    assert "fake-password" not in response.text
    assert "request_id" not in get_contextvars()


async def test_handled_errors_and_unknown_paths_are_logged_safely(test_settings) -> None:
    app = create_app(test_settings)

    @app.get("/test/denied")
    async def denied():
        raise UnauthorizedError()

    @app.get("/test/number/{value}")
    async def number(value: int):
        return {"value": value}

    with capture_logs(processors=[merge_contextvars]) as logs:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            denied_response = await client.get("/test/denied")
            invalid = await client.get("/test/number/not-a-number")
            missing = await client.get("/unknown/private-path-segment?token=fake-token")

    assert denied_response.status_code == 401
    assert denied_response.json()["code"] == "unauthorized"
    assert invalid.status_code == 400
    assert invalid.json()["code"] == "bad-request"
    assert missing.status_code == 404
    assert all(response.headers["x-request-id"] for response in (denied_response, invalid, missing))
    events = [event for event in logs if event["event"] == "http_request_completed"]
    assert [event["status_code"] for event in events] == [401, 400, 404]
    assert events[2]["route"] == "<unmatched>"
    assert all(event["log_level"] == "warning" for event in events)
    for value in ("private-path-segment", "fake-token", "not-a-number"):
        assert value not in json.dumps(logs)


async def test_started_response_failure_is_not_replaced() -> None:
    async def partial(scope, receive, send):
        await send({"type": "http.response.start", "status": 200, "headers": []})
        raise RuntimeError("fake stream secret")

    messages = []

    async def send(message):
        messages.append(message)

    with capture_logs(processors=[merge_contextvars]) as logs:
        with pytest.raises(RuntimeError):
            await RequestLoggingMiddleware(partial)({"type": "http", "method": "GET"}, AsyncMock(), send)
    assert len(messages) == 1
    assert messages[0]["status"] == 200
    assert completion(logs)["outcome"] == "failed"
    assert "fake stream secret" not in json.dumps(logs)
    assert "request_id" not in get_contextvars()


async def test_cancelled_request_clears_context_without_fabricating_response() -> None:
    async def cancelled(scope, receive, send):
        raise asyncio.CancelledError()

    send = AsyncMock()
    with capture_logs(processors=[merge_contextvars]) as logs:
        with pytest.raises(asyncio.CancelledError):
            await RequestLoggingMiddleware(cancelled)({"type": "http", "method": "GET"}, AsyncMock(), send)
    send.assert_not_awaited()
    assert completion(logs)["status_code"] is None
    assert completion(logs)["outcome"] == "cancelled"
    assert "request_id" not in get_contextvars()


def test_redaction_covers_nested_credentials_and_sensitive_urls() -> None:
    record = {
        "X-Internal-Service-Key": "fake-service-key",
        "nested": ({"POSTGRES_PASSWORD": "fake-db-password", "Cookie": "fake-cookie"},),
        "message": (
            "https://rpc.example/fake-rpc-key?token=fake-query-token "
            "postgresql+asyncpg://user:fake-password@host/db "
            "Basic fake-basic-value Bearer fake-opaque-token "
            "eyJhbGciOiJIUzI1NiJ9.fakepayload.fakesignature "
            + "a" * 64
        ),
        "exception": RuntimeError("fake-exception-secret"),
    }
    result = redact_secrets(None, "info", record)
    serialized = json.dumps(result)
    assert "fake" not in serialized
    assert "[REDACTED_URL]" in serialized
    assert "[REDACTED_HEX64]" in serialized
    assert "[REDACTED_JWT]" in serialized
    assert result["exception"] == "RuntimeError"


def test_configured_logger_emits_safe_json(capsys, monkeypatch) -> None:
    # Restore process-global logging settings after the test.
    original_config = structlog.get_config().copy()
    for name in ("httpx", "httpcore", "web3", "aiohttp.client", "sqlalchemy.engine"):
        target = logging.getLogger(name)
        monkeypatch.setattr(target, "level", target.level)
    monkeypatch.setattr(logging.getLogger("uvicorn.access"), "disabled", False)

    try:
        configure_logging("INFO")
        get_logger("test.module").info("test_event", password="fake-json-secret")
        event = json.loads(capsys.readouterr().out)
        assert event["event"] == "test_event"
        assert event["module"] == "test.module"
        assert event["level"] == "info"
        assert event["password"] == "[REDACTED]"
        assert event["timestamp"]
        assert logging.getLogger("uvicorn.access").disabled is True
        assert logging.getLogger("httpx").level >= logging.WARNING
    finally:
        structlog.configure(**original_config)


async def test_privy_failure_logs_do_not_expose_identity_or_url(test_settings) -> None:
    def fail(request: httpx.Request):
        raise httpx.ConnectError("https://rpc.example/fake-secret", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(fail)) as client:
        service = PrivyAuthService(test_settings, http_client=client)
        with capture_logs(processors=[merge_contextvars]) as logs:
            with pytest.raises(ServiceUnavailableError, match="Unable to reach authentication keys"):
                await service._get_jwks()
            with pytest.raises(ServiceUnavailableError, match="Unable to verify wallet ownership"):
                await service.resolve_user_wallets("did:privy:fake-private-user")

    assert {event["event"] for event in logs} == {"privy_jwks_fetch_failed", "privy_user_lookup_failed"}
    assert all(event["error_type"] == "ConnectError" for event in logs)
    assert "fake-secret" not in json.dumps(logs)
    assert "fake-private-user" not in json.dumps(logs)


async def test_indexer_reports_duration_and_safe_failures(monkeypatch, test_settings) -> None:
    monkeypatch.setattr(indexer, "get_settings", lambda: test_settings)
    monkeypatch.setattr(indexer, "index_once", AsyncMock(side_effect=[
        {"DemoUSDC": 2}, RuntimeError("fake-rpc-key"), asyncio.CancelledError(),
    ]))
    monkeypatch.setattr(indexer.asyncio, "sleep", AsyncMock())
    with capture_logs(processors=[merge_contextvars]) as logs:
        with pytest.raises(asyncio.CancelledError):
            await indexer.run_worker(manage_engine=False)
    tick = next(event for event in logs if event["event"] == "indexer_tick")
    failed = next(event for event in logs if event["event"] == "indexer_tick_failed")
    assert tick["counts"] == {"DemoUSDC": 2}
    assert tick["duration_ms"] >= 0
    assert failed["duration_ms"] >= 0
    assert failed["error_type"] == "RuntimeError"
    assert failed["consecutive_failures"] == 1
    assert "fake-rpc-key" not in json.dumps(logs)
