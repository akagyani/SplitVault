"""ASGI request correlation and safe completion logs."""

import asyncio
from time import perf_counter
from uuid import uuid4

from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from structlog.contextvars import bind_contextvars, reset_contextvars

from app.core.logging import get_logger

logger = get_logger(__name__)

_HTTP_METHODS = frozenset(
    {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "CONNECT", "TRACE"}
)


class RequestLoggingMiddleware:
    """Track an HTTP request without reading its body, query or credentials."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # Do not trust/echo client-supplied IDs: each request gets a fresh ID.
        request_id = str(uuid4())
        scope.setdefault("state", {})["request_id"] = request_id
        tokens = bind_contextvars(request_id=request_id)
        started_at = perf_counter()
        status_code: int | None = None
        response_started = False
        outcome = "completed"
        error_type: str | None = None

        async def send_with_id(message: Message) -> None:
            nonlocal response_started, status_code
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["X-Request-ID"] = request_id
                status_code = message["status"]
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        except asyncio.CancelledError:
            outcome = "cancelled"
            raise
        except Exception as exc:
            outcome = "failed"
            error_type = type(exc).__name__
            if response_started:
                # A partial/streamed response cannot safely be replaced.
                raise

            # Unexpected errors must not expose SQL, RPC URLs or exception
            # messages to clients or to the structured completion log.
            response = JSONResponse(
                status_code=500,
                content={"error": "An unexpected error occurred.", "code": "internal-error"},
                headers={"Cache-Control": "no-store"},
            )
            await response(scope, receive, send_with_id)
        finally:
            try:
                if status_code is None and outcome == "completed":
                    outcome = "incomplete"
                # Matched route templates are application-defined. Unmatched
                # paths may contain arbitrary credentials or identifiers.
                matched_route = scope.get("route")
                route = getattr(matched_route, "path", None) or "<unmatched>"
                method = scope["method"]
                fields = {
                    "method": method if method in _HTTP_METHODS else "OTHER",
                    "route": route,
                    "route_name": getattr(matched_route, "name", None),
                    "status_code": status_code,
                    "duration_ms": round((perf_counter() - started_at) * 1000, 3),
                    "outcome": outcome,
                }
                if error_type is not None:
                    fields["error_type"] = error_type

                if outcome == "failed" or (status_code is not None and status_code >= 500):
                    logger.error("http_request_completed", **fields)
                elif outcome in {"cancelled", "incomplete"} or (status_code is not None and status_code >= 400):
                    logger.warning("http_request_completed", **fields)
                else:
                    logger.info("http_request_completed", **fields)
            finally:
                reset_contextvars(**tokens)
