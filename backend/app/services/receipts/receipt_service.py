"""Transaction receipt service: cross-device persistence with on-chain verification."""

from decimal import Decimal

from app.core.exceptions import AppError
from app.core.security import normalize_address
from app.models.operations import TxReceipt
from app.repositories.vault_repo import VaultRepository
from app.services.blockchain.contracts import ContractReadService


class ReceiptService:
    """Manages persistent transaction receipts for authenticated wallets."""

    def __init__(self, repo: VaultRepository, contracts: ContractReadService | None = None) -> None:
        self._repo = repo
        self._contracts = contracts

    async def list_receipts(self, wallet_addresses: list[str], *, limit: int = 100) -> list[TxReceipt]:
        return await self._repo.list_receipts(wallet_addresses, limit=limit)

    async def save_receipt(
        self,
        *,
        wallet_address: str,
        kind: str,
        ref_id: str | None,
        event: str,
        title: str,
        summary: str,
        amount: int | None,
        direction: str,
        status_label: str,
        tone: str,
        at_unix: int,
        at_label: str,
        tx_hash: str | None,
        details: list[dict[str, str]],
    ) -> tuple[TxReceipt, bool]:
        if tx_hash and self._contracts is not None:
            valid = await self._contracts.verify_splitvault_transaction(tx_hash)
            if not valid:
                raise AppError("Transaction hash could not be verified on Base Sepolia.", code="invalid-tx-hash", status_code=422)

        receipt = TxReceipt(
            wallet_address=normalize_address(wallet_address),
            kind=kind,
            ref_id=ref_id or "",
            event=event,
            title=title,
            summary=summary,
            amount=Decimal(amount) if amount is not None else None,
            direction=direction,
            status_label=status_label,
            tone=tone,
            at_unix=at_unix,
            at_label=at_label,
            tx_hash=(tx_hash or "").lower(),
            details_json=details,
        )
        return await self._repo.create_receipt(receipt)
