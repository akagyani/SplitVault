"""Base Sepolia contract read, event retrieval, and transaction verification service."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

from app.core.config import BASE_SEPOLIA_CHAIN_ID, Settings, get_settings
from app.core.exceptions import AppError, ServiceUnavailableError
from app.core.security import normalize_address
from app.services.blockchain.provider import BlockchainProviderService

if TYPE_CHECKING:
    from web3 import AsyncWeb3
    from web3.contract import AsyncContract


def _load_eth_account() -> Any:
    """Import eth_account lazily so hosts without native _regex.pyd can run DB/API endpoints."""
    try:
        from eth_account import Account

        return Account
    except ImportError as exc:
        raise ServiceUnavailableError(
            "Blockchain signing runtime is unavailable on this host.",
            code="blockchain-runtime-unavailable",
        ) from exc


def _load_contract_logic_error() -> type[BaseException]:
    """Return Web3 ContractLogicError when available."""
    try:
        from web3.exceptions import ContractLogicError

        return ContractLogicError
    except ImportError:
        return RuntimeError

_ABI_DIR = Path(__file__).resolve().parents[2] / "abis"


def load_abi(name: str) -> list[dict[str, Any]]:
    """Load an exported ABI JSON file from app/abis/."""
    path = _ABI_DIR / f"{name}.abi.json"
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


@dataclass(frozen=True)
class SignedMerchantCharge:
    tx_hash: str
    nonce: int
    raw_transaction: bytes = field(repr=False)


class ContractReadService:
    """Reads authoritative state, events, and receipts from Base Sepolia contracts."""

    def __init__(self, provider: BlockchainProviderService, settings: Settings | None = None) -> None:
        self._provider = provider
        self._settings = settings or get_settings()
        self._abis = {
            "DemoUSDC": load_abi("DemoUSDC"),
            "GroupPoolEscrow": load_abi("GroupPoolEscrow"),
            "ReversibleTransfer": load_abi("ReversibleTransfer"),
            "RecurringAllowance": load_abi("RecurringAllowance"),
        }

    def _contract(self, w3: AsyncWeb3, abi_name: str, address: str | None) -> AsyncContract:
        if not address:
            raise ServiceUnavailableError(f"{abi_name} contract address is not configured.", code="contract-not-configured")
        checksum = w3.to_checksum_address(address)
        return w3.eth.contract(address=checksum, abi=self._abis[abi_name])

    # ---------------------------------------------------------------- DemoUSDC

    async def get_usdc_balance(self, account: str) -> int:
        addr = normalize_address(account)

        async def _call(w3: AsyncWeb3) -> int:
            c = self._contract(w3, "DemoUSDC", self._settings.demo_usdc_address)
            return int(await c.functions.balanceOf(w3.to_checksum_address(addr)).call())

        return await self._provider.execute(_call)

    async def get_usdc_allowance(self, owner: str, spender: str) -> int:
        owner_addr = normalize_address(owner)
        spender_addr = normalize_address(spender)

        async def _call(w3: AsyncWeb3) -> int:
            c = self._contract(w3, "DemoUSDC", self._settings.demo_usdc_address)
            return int(
                await c.functions.allowance(
                    w3.to_checksum_address(owner_addr),
                    w3.to_checksum_address(spender_addr),
                ).call()
            )

        return await self._provider.execute(_call)

    # --------------------------------------------------------- GroupPoolEscrow

    async def get_pool(self, pool_id: int) -> dict[str, Any]:
        async def _call(w3: AsyncWeb3) -> dict[str, Any]:
            c = self._contract(w3, "GroupPoolEscrow", self._settings.group_pool_address)
            raw = await c.functions.getPool(pool_id).call()
            return {
                "id": int(raw[0]),
                "creator": normalize_address(raw[1]),
                "vendor": normalize_address(raw[2]),
                "title": str(raw[3]),
                "target_amount": int(raw[4]),
                "total_deposited": int(raw[5]),
                "deadline": int(raw[6]),
                "expected_participants": int(raw[7]),
                "participant_count": int(raw[8]),
                "settled": bool(raw[9]),
                "cancelled": bool(raw[10]),
            }

        return await self._provider.execute(_call)

    async def get_user_contribution(self, pool_id: int, user: str) -> int:
        addr = normalize_address(user)

        async def _call(w3: AsyncWeb3) -> int:
            c = self._contract(w3, "GroupPoolEscrow", self._settings.group_pool_address)
            return int(await c.functions.contributions(pool_id, w3.to_checksum_address(addr)).call())

        return await self._provider.execute(_call)

    # ------------------------------------------------------ ReversibleTransfer

    async def get_transfer(self, transfer_id: int) -> dict[str, Any]:
        async def _call(w3: AsyncWeb3) -> dict[str, Any]:
            c = self._contract(w3, "ReversibleTransfer", self._settings.reversible_transfer_address)
            raw = await c.functions.getTransfer(transfer_id).call()
            return {
                "id": int(raw[0]),
                "sender": normalize_address(raw[1]),
                "recipient": normalize_address(raw[2]),
                "amount": int(raw[3]),
                "note": str(raw[4]),
                "created_at": int(raw[5]),
                "unlock_time": int(raw[6]),
                "status": int(raw[7]),
            }

        return await self._provider.execute(_call)

    # ------------------------------------------------------ RecurringAllowance

    async def get_mandate(self, mandate_id: int) -> dict[str, Any]:
        async def _call(w3: AsyncWeb3) -> dict[str, Any]:
            c = self._contract(w3, "RecurringAllowance", self._settings.recurring_allowance_address)
            raw = await c.functions.getMandate(mandate_id).call()
            return {
                "id": int(raw[0]),
                "payer": normalize_address(raw[1]),
                "payee": normalize_address(raw[2]),
                "label": str(raw[3]),
                "max_amount_per_period": int(raw[4]),
                "period_seconds": int(raw[5]),
                "last_charged_at": int(raw[6]),
                "total_charged": int(raw[7]),
                "active": bool(raw[8]),
            }

        return await self._provider.execute(_call)

    # ---------------------------------------------------- Events & Receipts

    async def get_latest_block(self) -> tuple[int, str]:
        async def _call(w3: AsyncWeb3) -> tuple[int, str]:
            block = await w3.eth.get_block("latest")
            return int(block["number"]), block["hash"].hex()

        return await self._provider.execute(_call)

    async def get_block_hash(self, block_number: int) -> str:
        async def _call(w3: AsyncWeb3) -> str:
            block = await w3.eth.get_block(block_number)
            return block["hash"].hex()

        return await self._provider.execute(_call)

    async def get_transaction_receipt(self, tx_hash: str) -> dict[str, Any] | None:
        async def _call(w3: AsyncWeb3) -> dict[str, Any] | None:
            from web3.exceptions import TransactionNotFound

            try:
                receipt = await w3.eth.get_transaction_receipt(tx_hash)
            except TransactionNotFound:
                return None
            return dict(receipt) if receipt is not None else None

        return await self._provider.execute(_call)

    async def verify_splitvault_transaction(self, tx_hash: str) -> bool:
        """Confirm a tx hash is mined with status=1 and touched a configured SplitVault contract."""
        known = {
            addr
            for addr in (
                self._settings.demo_usdc_address,
                self._settings.group_pool_address,
                self._settings.reversible_transfer_address,
                self._settings.recurring_allowance_address,
            )
            if addr
        }
        # Without a configured contract we cannot verify that this is a
        # SplitVault transaction. Never accept an arbitrary successful hash.
        if not known:
            return False
        receipt = await self.get_transaction_receipt(tx_hash)
        if not receipt or int(receipt.get("status", 0)) != 1:
            return False
        log_addrs = {normalize_address(log["address"]) for log in receipt.get("logs", []) if log.get("address")}
        return bool(known & log_addrs)

    async def get_contract_events(
        self, abi_name: str, contract_address: str, from_block: int, to_block: int
    ) -> list[dict[str, Any]]:
        """Fetch and decode all ABI events for `contract_address` in [from_block, to_block]."""

        async def _call(w3: AsyncWeb3) -> list[dict[str, Any]]:
            checksum = w3.to_checksum_address(contract_address)
            logs = await w3.eth.get_logs({"address": checksum, "fromBlock": from_block, "toBlock": to_block})
            contract = self._contract(w3, abi_name, contract_address)
            decoded: list[dict[str, Any]] = []
            for log in logs:
                if log.get("removed") or normalize_address(log["address"]) != normalize_address(contract_address):
                    raise ServiceUnavailableError("Unexpected event log.", code="indexer-invalid-log")
                for event_abi in [item for item in self._abis[abi_name] if item.get("type") == "event"]:
                    try:
                        parsed = getattr(contract.events, event_abi["name"])().process_log(log)
                        decoded.append(
                            {
                                "event_name": parsed["event"],
                                "block_number": int(parsed["blockNumber"]),
                                "block_hash": parsed["blockHash"].hex(),
                                "tx_hash": parsed["transactionHash"].hex(),
                                "log_index": int(parsed["logIndex"]),
                                "args": {k: (v.lower() if isinstance(v, str) and v.startswith("0x") and len(v) == 42 else v) for k, v in dict(parsed["args"]).items()},
                            }
                        )
                        break
                    except Exception:
                        continue
                else:
                    # Silently skipping an unknown or malformed log would
                    # permanently advance the cursor past that event.
                    raise ServiceUnavailableError("Unable to decode contract event.", code="indexer-decode-error")
            return decoded

        return await self._provider.execute(_call)

    # ---------------------------------------------- Merchant Charge Execution

    async def prepare_merchant_charge(
        self, mandate_id: int, amount: int, private_key: str
    ) -> SignedMerchantCharge:
        """Read/simulate and sign locally; never broadcast inside a retryable read."""
        if self._settings.chain_id != BASE_SEPOLIA_CHAIN_ID:
            raise ServiceUnavailableError(
                "Demo merchant signing is restricted to Base Sepolia.", code="unsupported-demo-chain",
            )
        account_cls = _load_eth_account()
        account = account_cls.from_key(private_key)
        logic_error_cls = _load_contract_logic_error()

        async def _call(w3: AsyncWeb3) -> dict[str, Any]:
            c = self._contract(w3, "RecurringAllowance", self._settings.recurring_allowance_address)
            fn = c.functions.executeCharge(mandate_id, amount)
            try:
                await fn.call({"from": account.address})
            except logic_error_cls as exc:
                raise AppError(
                    "Mandate charge rejected by contract.", code="ContractRevert", status_code=400
                ) from exc
            nonce = await w3.eth.get_transaction_count(account.address, "pending")
            return await fn.build_transaction(
                {"from": account.address, "nonce": nonce, "chainId": self._settings.chain_id}
            )

        tx = await self._provider.execute(_call)
        signed = account.sign_transaction(tx)
        return SignedMerchantCharge(
            tx_hash="0x" + bytes(signed.hash).hex(),
            nonce=int(tx["nonce"]),
            raw_transaction=bytes(signed.raw_transaction),
        )

    async def broadcast_merchant_charge(self, signed: SignedMerchantCharge) -> None:
        """Retry only identical signed bytes, never allocate another nonce."""
        if self._settings.chain_id != BASE_SEPOLIA_CHAIN_ID:
            raise ServiceUnavailableError(
                "Demo merchant signing is restricted to Base Sepolia.", code="unsupported-demo-chain",
            )
        async def _call(w3: AsyncWeb3) -> None:
            returned_hash = await w3.eth.send_raw_transaction(signed.raw_transaction)
            if "0x" + bytes(returned_hash).hex() != signed.tx_hash:
                raise ServiceUnavailableError(
                    "RPC returned a different transaction hash.",
                    code="tx-hash-mismatch",
                )

        await self._provider.execute(_call)

    async def wait_merchant_charge_confirmation(
        self, tx_hash: str, *, mandate_id: int, amount: int, payer: str, payee: str
    ) -> dict[str, Any]:
        """Wait for receipt, verify `status == 1`, and parse `MandateCharged` event."""

        async def _call(w3: AsyncWeb3) -> dict[str, Any]:
            c = self._contract(w3, "RecurringAllowance", self._settings.recurring_allowance_address)
            from web3.exceptions import TimeExhausted

            try:
                receipt = await w3.eth.wait_for_transaction_receipt(tx_hash, timeout=60)
            except (TimeoutError, TimeExhausted) as exc:
                raise AppError(
                    "Transaction confirmation timed out.", code="tx-timeout", status_code=504
                ) from exc

            receipt_status = receipt.get("status")
            if receipt_status == 0:
                raise AppError(
                    "The merchant charge transaction reverted.",
                    code="tx-reverted",
                    status_code=502,
                )
            if receipt_status != 1:
                raise AppError(
                    "The transaction receipt did not provide a confirmed status.",
                    code="not-confirmed",
                    status_code=502,
                )

            events = c.events.MandateCharged().process_receipt(receipt)
            matching = [
                evt for evt in events
                if normalize_address(evt["address"]) == normalize_address(c.address)
                and int(evt["args"]["mandateId"]) == mandate_id
                and int(evt["args"]["amount"]) == amount
                and normalize_address(evt["args"]["payer"]) == normalize_address(payer)
                and normalize_address(evt["args"]["payee"]) == normalize_address(payee)
            ]
            if len(matching) != 1:
                raise AppError(
                    "Charge receipt does not contain exactly one matching MandateCharged event.",
                    code="not-confirmed",
                    status_code=502,
                )
            evt = matching[0]
            return {
                "tx_hash": tx_hash,
                "block_number": int(receipt["blockNumber"]),
                "charged_at": int(evt["args"]["chargedAt"]),
                "amount": int(evt["args"]["amount"]),
            }

        return await self._provider.execute(_call)
