"""Bounded, per-process admission control before auth, DB and RPC work."""

import asyncio
import ipaddress
import math
from dataclasses import dataclass
from threading import Lock
from time import monotonic
from typing import Callable

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import Settings

_WINDOW_SECONDS = 60
_PROBES = frozenset({"/api/v1/livez", "/api/v1/readyz"})
_READ_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def peer_key(scope: Scope) -> str:
    """Use the ASGI peer, never read spoofable forwarding headers ourselves."""
    client = scope.get("client")
    if not client:
        return "unknown"
    try:
        address = ipaddress.ip_address(client[0])
    except ValueError:
        return "unknown"
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)
        # Prevent trivial rotation through addresses in a single IPv6 subnet.
        return str(ipaddress.ip_network((address, 64), strict=False))
    return str(address)


@dataclass
class _PeerWindow:
    total: int = 0
    sensitive: int = 0


class FixedWindowLimiter:
    """Single-process, fixed-window admission budget with bounded state."""

    def __init__(self, settings: Settings, clock: Callable[[], float] = monotonic) -> None:
        self._settings = settings
        self._clock = clock
        self._lock = Lock()
        self._window: int | None = None
        self._total = 0
        self._peers: dict[str, _PeerWindow] = {}

    def admit(self, key: str, *, sensitive: bool) -> int | None:
        """Return None if admitted; otherwise seconds until the next window."""
        with self._lock:
            now = self._clock()
            window = int(now // _WINDOW_SECONDS)
            if window != self._window:
                self._window = window
                self._total = 0
                self._peers.clear()
            retry_after = max(1, math.ceil((window + 1) * _WINDOW_SECONDS - now))

            if self._total >= self._settings.api_rate_global_per_minute:
                return retry_after
            peer = self._peers.get(key)
            if peer is None:
                if len(self._peers) >= self._settings.api_rate_max_peers:
                    # Do not evict a live bucket: that would reset its limit.
                    return retry_after
                peer = self._peers[key] = _PeerWindow()

            if peer.total >= self._settings.api_rate_peer_per_minute:
                return retry_after
            if sensitive and peer.sensitive >= self._settings.api_rate_sensitive_per_minute:
                return retry_after

            self._total += 1
            peer.total += 1
            if sensitive:
                peer.sensitive += 1
            return None


def _relative_path(scope: Scope) -> str:
    path = scope.get("path", "")
    root = scope.get("root_path", "")
    if root and path.startswith(root + "/"):
        return path[len(root):]
    return path


async def _reject(
    scope: Scope,
    receive: Receive,
    send: Send,
    *,
    status: int,
    code: str,
    message: str,
    retry_after: int | None = None,
) -> None:
    headers = {"Cache-Control": "no-store"}
    if retry_after is not None:
        headers["Retry-After"] = str(retry_after)
    await JSONResponse({"error": message, "code": code}, status_code=status, headers=headers)(
        scope, receive, send
    )


class APIGuardMiddleware:
    """Rate-limit admission and cap streamed bodies before route dependencies."""

    def __init__(self, app: ASGIApp, settings: Settings) -> None:
        self.app = app
        self.settings = settings
        self.limiter = FixedWindowLimiter(settings)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope["method"]
        path = _relative_path(scope)
        is_probe = method == "GET" and path in _PROBES
        if not is_probe:
            sensitive = method not in _READ_METHODS or path.rstrip("/") == "/api/v1/health"
            retry = self.limiter.admit(peer_key(scope), sensitive=sensitive)
            if retry is not None:
                await _reject(
                    scope, receive, send, status=429, code="rate-limited",
                    message="Too many requests. Wait and try again.", retry_after=retry,
                )
                return

        # Reject overlarge declared lengths without reading request data.
        # Still enforce the actual bytes below for chunked or missing lengths.
        lengths = [value.strip() for name, value in scope.get("headers", []) if name.lower() == b"content-length"]
        limit = self.settings.api_max_body_bytes
        if lengths:
            if len(lengths) != 1 or not lengths[0].isdigit() or len(lengths[0]) > 20:
                await _reject(
                    scope, receive, send, status=400, code="bad-request",
                    message="Invalid Content-Length.",
                )
                return
            if int(lengths[0]) > limit:
                await _reject(
                    scope, receive, send, status=413, code="payload-too-large",
                    message="Request body is too large.",
                )
                return

        body = bytearray()
        too_large = False
        try:
            async with asyncio.timeout(self.settings.api_body_timeout_seconds):
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    chunk = message.get("body", b"")
                    if len(chunk) > limit - len(body):
                        too_large = True
                        break
                    body.extend(chunk)
                    if not message.get("more_body", False):
                        break
        except TimeoutError:
            await _reject(
                scope, receive, send, status=408, code="request-timeout",
                message="Request body was not received in time.",
            )
            return

        if too_large:
            await _reject(
                scope, receive, send, status=413, code="payload-too-large",
                message="Request body is too large.",
            )
            return

        # Replay the bounded body exactly once, then pass through disconnect
        # notifications. This preserves FastAPI's own parsing and validation.
        replayed = False

        async def replay() -> Message:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)
