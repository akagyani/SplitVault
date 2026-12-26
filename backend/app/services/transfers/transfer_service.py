"""Transfer service: indexed reads and ReversibleTransfer event projection."""

from decimal import Decimal
from typing import Any

from app.core.security import normalize_address
from app.models.vault import Transfer
from app.repositories.vault_repo import VaultRepository


class TransferService:
    """Manages indexed ReversibleTransfer projections."""

    def __init__(self, repo: VaultRepository, chain_id: int) -> None:
        self._repo = repo
        self._chain_id = chain_id

    async def list_transfers(
        self,
        wallet_addresses: list[str],
        *,
        limit: int = 50,
        cursor: int | None = None,
        role: str = "all",
        status: int | None = None,
    ) -> list[Transfer]:
        return await self._repo.list_transfers_for_wallets(
            wallet_addresses, limit=limit, cursor=cursor, role=role, status=status
        )

    async def apply_event(self, contract_address: str, event: dict[str, Any]) -> None:
        name = event["event_name"]
        args = event["args"]
        tx_hash = event["tx_hash"]
        block_number = int(event["block_number"])
        transfer_id = int(args["transferId"])

        addr = normalize_address(contract_address)
        existing = await self._repo.session.get(Transfer, transfer_id)
        if existing is not None and (existing.chain_id != self._chain_id or existing.contract_address != addr):
            raise ValueError("Projection ID belongs to a different chain or contract.")

        if name == "TransferInitiated":
            if existing is not None:
                raise ValueError("Creation event conflicts with an existing projection.")
            await self._repo.upsert_transfer(
                Transfer(
                    id=transfer_id,
                    chain_id=self._chain_id,
                    contract_address=normalize_address(contract_address),
                    sender_address=normalize_address(args["sender"]),
                    recipient_address=normalize_address(args["recipient"]),
                    amount=Decimal(int(args["amount"])),
                    note=str(args.get("note", "")),
                    created_at_unix=int(args["createdAt"]),
                    unlock_time_unix=int(args["unlockTime"]),
                    status=0,
                    initiated_tx_hash=tx_hash,
                    created_block=block_number,
                )
            )
            return

        if existing is None:
            raise ValueError("Transfer creation event is missing.")

        if name == "TransferCancelled":
            existing.status = 2
            existing.resolved_tx_hash = tx_hash
            await self._repo.upsert_transfer(existing)
        elif name == "TransferFinalized":
            existing.status = 1
            existing.finalized_early = bool(args.get("finalizedEarly", False))
            existing.resolved_tx_hash = tx_hash
            await self._repo.upsert_transfer(existing)
        else:
            raise ValueError("Unexpected projection event.")
