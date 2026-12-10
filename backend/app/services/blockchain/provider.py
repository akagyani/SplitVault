"""AsyncWeb3 provider management with chain ID validation and retry/fallback."""

import asyncio
from collections.abc import Awaitable, Callable
from typing import TypeVar

from web3 import AsyncHTTPProvider, AsyncWeb3
from web3.exceptions import Web3Exception

from app.core.config import Settings, get_settings
from app.core.exceptions import ServiceUnavailableError
from app.core.logging import get_logger

logger = get_logger(__name__)
T = TypeVar("T")


class BlockchainProviderService:
    """Manages AsyncWeb3 RPC clients for Base Sepolia (chainId 84532)."""

    def __init__(self, settings: Settings | None = None, web3_client: AsyncWeb3 | None = None) -> None:
        self._settings = settings or get_settings()
        self._primary_w3 = web3_client
        self._fallback_w3: AsyncWeb3 | None = None
        self._verified_chain = False

    def _build_w3(self, rpc_url: str) -> AsyncWeb3:
        provider = AsyncHTTPProvider(
            rpc_url,
            request_kwargs={"timeout": self._settings.rpc_timeout_seconds},
        )
        return AsyncWeb3(provider)

    @property
    def primary(self) -> AsyncWeb3:
        if self._primary_w3 is None:
            self._primary_w3 = self._build_w3(self._settings.base_sepolia_rpc_url)
        return self._primary_w3

    @property
    def fallback(self) -> AsyncWeb3 | None:
        if self._fallback_w3 is None and self._settings.base_sepolia_rpc_fallback_url:
            self._fallback_w3 = self._build_w3(self._settings.base_sepolia_rpc_fallback_url)
        return self._fallback_w3

    async def assert_chain_id(self, w3: AsyncWeb3 | None = None) -> int:
        """Verify the connected RPC matches the configured chain ID (84532)."""
        client = w3 or self.primary
        chain_id = await client.eth.chain_id
        if int(chain_id) != self._settings.chain_id:
            raise ServiceUnavailableError(
                f"RPC chain mismatch: expected {self._settings.chain_id}, got {chain_id}.",
                code="rpc-chain-mismatch",
            )
        self._verified_chain = True
        return int(chain_id)

    async def execute(self, fn: Callable[[AsyncWeb3], Awaitable[T]]) -> T:
        """Run an AsyncWeb3 call with chain validation, retries, and fallback RPC."""
        clients = [self.primary]
        if self.fallback is not None:
            clients.append(self.fallback)

        last_exc: Exception | None = None
        for client in clients:
            for attempt in range(3):
                try:
                    if not self._verified_chain:
                        await self.assert_chain_id(client)
                    return await fn(client)
                except ServiceUnavailableError:
                    raise
                except (Web3Exception, TimeoutError, OSError) as exc:
                    last_exc = exc
                    if attempt < 2:
                        await asyncio.sleep(0.25 * (2**attempt))
                    logger.warning("rpc_call_retry", attempt=attempt + 1, error=str(exc))

        raise ServiceUnavailableError("Base Sepolia RPC is temporarily unavailable.", code="rpc-unavailable") from last_exc
