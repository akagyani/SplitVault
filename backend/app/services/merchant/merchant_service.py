"""Merchant payment service: full PENDING -> SUBMITTED -> CONFIRMED lifecycle."""

from decimal import Decimal
import time
from typing import Any

from app.core.config import BASE_SEPOLIA_CHAIN_ID, Settings, get_settings
from app.core.exceptions import AppError, ConflictError, ForbiddenError, RateLimitError, ServiceUnavailableError
from app.core.logging import get_logger
from app.core.security import hash_request_payload, normalize_address
from app.models.operations import TxReceipt
from app.repositories.vault_repo import VaultRepository
from app.services.blockchain.contracts import ContractReadService


def _load_eth_account() -> Any:
    try:
        from eth_account import Account

        return Account
    except ImportError as exc:
        raise ServiceUnavailableError(
            "Blockchain signing runtime is unavailable on this host.",
            code="blockchain-runtime-unavailable",
        ) from exc

logger = get_logger(__name__)


class MerchantPaymentService:
    """Executes server-signed RecurringAllowance.executeCharge with full preflight and lifecycle tracking."""

    def __init__(
        self,
        repo: VaultRepository,
        contracts: ContractReadService,
        settings: Settings | None = None,
    ) -> None:
        self._repo = repo
        self._contracts = contracts
        self._settings = settings or get_settings()

    async def execute_demo_charge(
        self,
        *,
        mandate_id: int,
        amount: int | None,
        rate_limit_key: str,
        verified_wallets: list[str],
        requested_by_user_id: str | None = None,
        idempotency_key: str | None = None,
        now_unix: int | None = None,
    ) -> tuple[int, dict[str, str]]:
        """Execute a merchant charge and return `(status_code, response_body)`."""
        if self._settings.chain_id != BASE_SEPOLIA_CHAIN_ID:
            raise ServiceUnavailableError(
                "Demo merchant signing is restricted to Base Sepolia.", code="unsupported-demo-chain",
            )
        if not verified_wallets:
            raise ForbiddenError("A verified wallet is required for demo charges.")

        raw_key = (
            self._settings.demo_merchant_private_key.get_secret_value().strip()
            if self._settings.demo_merchant_private_key
            else None
        )
        if not raw_key or not self._settings.recurring_allowance_address:
            raise ServiceUnavailableError(
                "The demo merchant isn't set up on this server, so charges can't be simulated yet.",
                code="merchant-not-configured",
            )

        allowed = await self._repo.check_and_increment_rate_limit(
            f"merchant:charge:{rate_limit_key}", max_hits=12, window_seconds=60
        )
        if not allowed:
            raise RateLimitError("Too many charge attempts. Wait a minute and try again.")

        account_cls = _load_eth_account()
        merchant_addr = normalize_address(account_cls.from_key(raw_key).address)
        mandate = await self._contracts.get_mandate(mandate_id)

        # 1. Merchant payee authorization
        if mandate["payee"] != merchant_addr:
            raise AppError(
                "This subscription isn't paid to the demo merchant, so it can't be charged from here.",
                code="not-demo-merchant",
                status_code=400,
            )

        # 2. Caller authorization is mandatory, including for cached responses.
        if mandate["payer"] not in verified_wallets:
            raise ForbiddenError("You can only trigger demo charges on your own subscription.")

        # Scope retries to the authenticated caller, not the entire merchant endpoint.
        scope = f"merchant:charge:{rate_limit_key}"
        req_hash = hash_request_payload(
            {"mandateId": str(mandate_id), "amount": str(amount) if amount is not None else None}
        )
        if idempotency_key:
            cached = await self._repo.get_idempotency(scope, idempotency_key)
            if cached is not None:
                if cached.request_hash != req_hash:
                    raise ConflictError("Idempotency-Key reused with different payload.")
                return cached.response_status, dict(cached.response_body)

        # 3. Active mandate check
        if not mandate["active"]:
            raise AppError("This mandate has been revoked.", code="MandateNotActive", status_code=400)

        # 4. Spending cap & zero-amount check
        charge_amount = amount if amount is not None else int(mandate["max_amount_per_period"])
        if charge_amount <= 0:
            raise AppError("Enter an amount greater than $0.", code="ZeroAmount", status_code=400)
        if charge_amount > int(mandate["max_amount_per_period"]):
            raise AppError(
                "That's above the mandate's limit per period.",
                code="AmountExceedsMax",
                status_code=400,
            )

        # 5. Period restriction check
        current_time = now_unix if now_unix is not None else int(time.time())
        last_charged = int(mandate["last_charged_at"])
        period_seconds = int(mandate["period_seconds"])
        if last_charged > 0:
            available_at = last_charged + period_seconds
            if current_time < available_at:
                raise AppError(
                    "Already charged for this period.",
                    code="PeriodNotElapsed",
                    status_code=400,
                )

        # 6. Payer USDC allowance & balance check
        payer = mandate["payer"]
        if self._settings.demo_usdc_address:
            allowance = await self._contracts.get_usdc_allowance(payer, self._settings.recurring_allowance_address)
            if allowance < charge_amount:
                raise AppError(
                    "USDC spending approval is too low for this payment.",
                    code="ERC20InsufficientAllowance",
                    status_code=400,
                )
            balance = await self._contracts.get_usdc_balance(payer)
            if balance < charge_amount:
                raise AppError(
                    "Not enough USDC for this subscription charge.",
                    code="ERC20InsufficientBalance",
                    status_code=400,
                )

        # 7. Reserve atomically; no time-based expiry and no check-then-insert race.
        job = await self._repo.reserve_merchant_job(
            mandate_id=mandate_id,
            requested_by_user_id=requested_by_user_id,
            amount=Decimal(charge_amount),
            signer_address=merchant_addr,
        )
        if job is None:
            raise ConflictError(
                "A charge for this subscription or signing account is already in progress or awaiting reconciliation.",
                code="duplicate-transaction",
            )

        job_id = job.id
        logger.info("merchant_charge_pending", job_id=job_id, mandate_id=mandate_id)

        # Recheck an idempotency result after acquiring the reservation.
        if idempotency_key:
            cached = await self._repo.get_idempotency(scope, idempotency_key)
            if cached is not None:
                await self._repo.update_merchant_job(job_id, status="FAILED", error_code="not-broadcast")
                if cached.request_hash != req_hash:
                    raise ConflictError("Idempotency-Key reused with different payload.")
                return cached.response_status, dict(cached.response_body)

        # Preparation performs no broadcast, so a known preparation failure is safe to release.
        try:
            signed = await self._contracts.prepare_merchant_charge(mandate_id, charge_amount, raw_key)
        except AppError as exc:
            await self._repo.update_merchant_job(job_id, status="FAILED", error_code=exc.code)
            raise

        # Persist transaction identity BEFORE sending anything over the network.
        # SUBMITTED means broadcast may have happened, not proof of node acceptance.
        tx_hash = signed.tx_hash
        await self._repo.update_merchant_job(
            job_id, status="SUBMITTED", tx_hash=tx_hash, signer_nonce=signed.nonce
        )
        try:
            await self._contracts.broadcast_merchant_charge(signed)
        except AppError as exc:
            await self._repo.update_merchant_job(job_id, status="SUBMITTED", error_code=exc.code)
            logger.warning("merchant_charge_needs_reconciliation", job_id=job_id, mandate_id=mandate_id, code=exc.code)
            raise

        logger.info("merchant_charge_submitted", job_id=job_id, mandate_id=mandate_id, tx_hash=tx_hash)

        try:
            confirmation = await self._contracts.wait_merchant_charge_confirmation(
                tx_hash, mandate_id=mandate_id, amount=charge_amount, payer=payer, payee=merchant_addr
            )
        except AppError as exc:
            # Only an explicitly reverted receipt is a known failed onchain transaction.
            status = "FAILED" if exc.code == "tx-reverted" else "SUBMITTED"
            await self._repo.update_merchant_job(job_id, status=status, error_code=exc.code)
            logger.warning("merchant_charge_confirmation_error", job_id=job_id, mandate_id=mandate_id, code=exc.code)
            raise

        # Keep the reservation until the confirmed transaction's metadata has been persisted.
        await self._repo.create_receipt(
            TxReceipt(
                wallet_address=payer,
                kind="subscription",
                ref_id=str(mandate_id),
                event="charged",
                title=str(mandate["label"]),
                summary="Merchant pulled recurring subscription payment.",
                amount=Decimal(charge_amount),
                direction="out",
                status_label="Charged",
                tone="success",
                at_unix=int(confirmation.get("charged_at", current_time)),
                at_label="Charged",
                tx_hash=tx_hash.lower(),
                details_json=[{"label": "Mandate", "value": f"Mandate #{mandate_id}"}],
            )
        )

        body = {"hash": tx_hash}
        if idempotency_key:
            await self._repo.save_idempotency(scope, idempotency_key, req_hash, 200, body)
        await self._repo.update_merchant_job(job_id, status="CONFIRMED", tx_hash=tx_hash)
        logger.info("merchant_charge_confirmed", job_id=job_id, mandate_id=mandate_id, tx_hash=tx_hash)
        return 200, body
