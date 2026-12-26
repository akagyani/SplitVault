"""Mandate service: indexed reads and RecurringAllowance event projection."""

from decimal import Decimal
from typing import Any

from app.core.security import normalize_address
from app.models.vault import Mandate, MandateCharge
from app.repositories.vault_repo import VaultRepository


class MandateService:
    """Manages indexed RecurringAllowance projections."""

    def __init__(self, repo: VaultRepository, chain_id: int) -> None:
        self._repo = repo
        self._chain_id = chain_id

    async def list_mandates(
        self,
        wallet_addresses: list[str],
        *,
        limit: int = 50,
        cursor: int | None = None,
        active: bool | None = None,
    ) -> list[Mandate]:
        return await self._repo.list_mandates_for_wallets(
            wallet_addresses, limit=limit, cursor=cursor, active=active
        )

    async def apply_event(self, contract_address: str, event: dict[str, Any]) -> None:
        name = event["event_name"]
        args = event["args"]
        tx_hash = event["tx_hash"]
        block_number = int(event["block_number"])
        mandate_id = int(args["mandateId"])

        addr = normalize_address(contract_address)
        existing = await self._repo.session.get(Mandate, mandate_id)
        if existing is not None and (existing.chain_id != self._chain_id or existing.contract_address != addr):
            raise ValueError("Projection ID belongs to a different chain or contract.")

        if name == "MandateCreated":
            if existing is not None:
                raise ValueError("Creation event conflicts with an existing projection.")
            await self._repo.upsert_mandate(
                Mandate(
                    id=mandate_id,
                    chain_id=self._chain_id,
                    contract_address=normalize_address(contract_address),
                    payer_address=normalize_address(args["payer"]),
                    payee_address=normalize_address(args["payee"]),
                    label=str(args["label"]),
                    max_amount_per_period=Decimal(int(args["maxAmountPerPeriod"])),
                    period_seconds=int(args["periodSeconds"]),
                    last_charged_at_unix=0,
                    next_charge_at_unix=0,
                    total_charged=Decimal(0),
                    active=True,
                    created_tx_hash=tx_hash,
                    created_block=block_number,
                )
            )
            return

        if existing is None:
            raise ValueError("Mandate creation event is missing.")

        if name == "MandateCharged":
            charged_at = int(args["chargedAt"])
            next_charge_at = int(args["nextChargeAt"])
            existing.last_charged_at_unix = charged_at
            existing.next_charge_at_unix = next_charge_at
            existing.total_charged = Decimal(int(args["totalCharged"]))
            await self._repo.upsert_mandate(existing)
            await self._repo.record_mandate_charge(
                MandateCharge(
                    mandate_id=mandate_id,
                    chain_id=self._chain_id,
                    contract_address=normalize_address(contract_address),
                    amount=Decimal(int(args["amount"])),
                    charged_at_unix=charged_at,
                    next_charge_at_unix=next_charge_at,
                    tx_hash=tx_hash,
                    block_number=block_number,
                )
            )
        elif name == "MandateRevoked":
            existing.active = False
            existing.revoked_tx_hash = tx_hash
            await self._repo.upsert_mandate(existing)
        else:
            raise ValueError("Unexpected projection event.")
