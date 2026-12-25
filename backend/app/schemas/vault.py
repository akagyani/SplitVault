"""Pydantic v2 request and response schemas (uint256 values serialized as base-10 strings)."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.core.security import DIGITS_RE, TX_HASH_RE


class ErrorResponse(BaseModel):
    error: str
    code: str


class HealthResponse(BaseModel):
    ok: bool
    chainId: int
    db: str
    rpc: str
    indexer: dict[str, int | None]


class WalletDto(BaseModel):
    address: str
    walletType: str


class SessionResponse(BaseModel):
    userId: str
    privyDid: str
    primaryWallet: str
    wallets: list[WalletDto]


class PoolTxHashes(BaseModel):
    created: str
    settled: str | None = None
    cancelled: str | None = None


class PoolDto(BaseModel):
    id: str
    creator: str
    vendor: str
    title: str
    targetAmount: str
    totalDeposited: str
    deadline: str
    expectedParticipants: str
    participantCount: str
    settled: bool
    cancelled: bool
    myContribution: str = "0"
    txHashes: PoolTxHashes


class PoolListResponse(BaseModel):
    pools: list[PoolDto]
    nextCursor: str | None = None


class TransferTxHashes(BaseModel):
    initiated: str
    resolved: str | None = None


class TransferDto(BaseModel):
    id: str
    sender: str
    recipient: str
    amount: str
    note: str
    createdAt: str
    unlockTime: str
    status: int
    txHashes: TransferTxHashes


class TransferListResponse(BaseModel):
    transfers: list[TransferDto]
    nextCursor: str | None = None


class MandateTxHashes(BaseModel):
    created: str
    revoked: str | None = None


class MandateDto(BaseModel):
    id: str
    payer: str
    payee: str
    label: str
    maxAmountPerPeriod: str
    periodSeconds: str
    lastChargedAt: str
    totalCharged: str
    active: bool
    txHashes: MandateTxHashes


class MandateListResponse(BaseModel):
    mandates: list[MandateDto]
    nextCursor: str | None = None


class ReceiptDetailDto(BaseModel):
    label: str
    value: str


class ReceiptDetailCreateDto(ReceiptDetailDto):
    # Limit new writes without rejecting older stored receipts on reads.
    label: str = Field(max_length=128)
    value: str = Field(max_length=1024)


def _is_uint256(value: str) -> bool:
    return value.isascii() and bool(DIGITS_RE.fullmatch(value)) and int(value) <= 2**256 - 1


class ReceiptCreateRequest(BaseModel):
    kind: Literal["pool", "transfer", "subscription", "funds"]
    refId: str | None = Field(default=None, max_length=64)
    event: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=256)
    summary: str = Field(min_length=1, max_length=1000)
    amount: str | None = None
    direction: Literal["out", "in", "none"] = "none"
    statusLabel: str = Field(min_length=1, max_length=64)
    tone: Literal["success", "pending", "neutral", "danger"]
    at: int = Field(ge=0, le=2**63 - 1)
    atLabel: str = Field(default="Date", min_length=1, max_length=64)
    hash: str | None = None
    details: list[ReceiptDetailCreateDto] = Field(default_factory=list, max_length=32)

    @field_validator("amount")
    @classmethod
    def _validate_amount(cls, v: str | None) -> str | None:
        if v is not None and not _is_uint256(v):
            raise ValueError("Amount must be a non-negative integer string.")
        return v

    @field_validator("hash")
    @classmethod
    def _validate_hash(cls, v: str | None) -> str | None:
        if v is not None and not TX_HASH_RE.fullmatch(v):
            raise ValueError("Invalid transaction hash.")
        return v


class ReceiptDto(BaseModel):
    id: str
    kind: str
    refId: str | None
    event: str
    title: str
    summary: str
    amount: str | None
    direction: str
    statusLabel: str
    tone: str
    at: int
    atLabel: str
    hash: str | None
    simulated: bool = False
    details: list[ReceiptDetailDto]


class ReceiptListResponse(BaseModel):
    receipts: list[ReceiptDto]


class ReceiptCreateResponse(BaseModel):
    id: str
    deduplicated: bool


class MerchantChargeRequest(BaseModel):
    mandateId: str
    amount: str | None = None

    @field_validator("mandateId")
    @classmethod
    def _validate_mandate_id(cls, v: str) -> str:
        if not _is_uint256(v):
            raise ValueError("Choose a subscription to charge.")
        return v

    @field_validator("amount")
    @classmethod
    def _validate_charge_amount(cls, v: str | None) -> str | None:
        if v is not None and not _is_uint256(v):
            raise ValueError("That amount isn't valid.")
        return v


class MerchantChargeResponse(BaseModel):
    hash: str
