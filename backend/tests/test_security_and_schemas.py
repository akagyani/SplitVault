"""Unit tests for security helpers, log redaction, and Pydantic v2 schemas."""

import pytest
from pydantic import ValidationError

from app.core.logging import redact_secrets
from app.core.security import constant_time_equals, hash_request_payload, normalize_address
from app.schemas.vault import MerchantChargeRequest, ReceiptCreateRequest


def test_normalize_address_lowercases_and_validates() -> None:
    assert normalize_address("0xAbCdEf0123456789AbCdEf0123456789AbCdEf01") == (
        "0xabcdef0123456789abcdef0123456789abcdef01"
    )
    with pytest.raises(ValueError):
        normalize_address("0x1234")


def test_constant_time_equals() -> None:
    assert constant_time_equals("secret-1", "secret-1") is True
    assert constant_time_equals("secret-1", "secret-2") is False
    assert constant_time_equals(None, "secret-1") is False


def test_redact_secrets_strips_keys_and_jwts() -> None:
    event = {
        "authorization": "Bearer eyJ.eyJ.sig",
        "msg": "key=0x" + "a" * 64 + " and Bearer header.payload.signature",
        "nested": {"private_key": "0x" + "b" * 64},
    }
    redacted = redact_secrets(None, "info", event)
    assert redacted["authorization"] == "[REDACTED]"
    assert "[REDACTED_HEX64]" in redacted["msg"]
    assert "[REDACTED_JWT]" in redacted["msg"]
    assert redacted["nested"]["private_key"] == "[REDACTED]"


def test_schemas_enforce_uint256_digit_strings() -> None:
    req = MerchantChargeRequest(mandateId="12", amount="15000000")
    assert req.mandateId == "12"
    assert req.amount == "15000000"

    with pytest.raises(ValidationError):
        MerchantChargeRequest(mandateId="12.5")

    with pytest.raises(ValidationError):
        ReceiptCreateRequest(
            kind="pool",
            event="contributed",
            title="Dinner",
            summary="Paid $10",
            amount="-100",
            statusLabel="Paid",
            tone="success",
            at=1700000000,
        )


def test_hash_request_payload_is_deterministic() -> None:
    assert hash_request_payload({"b": 2, "a": 1}) == hash_request_payload({"a": 1, "b": 2})


def test_supabase_pooler_url_disables_statement_cache() -> None:
    from app.db.session import prepare_asyncpg_url_and_args

    url, args = prepare_asyncpg_url_and_args(
        "postgresql+asyncpg://postgres.ref:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require"
    )
    assert "sslmode" not in url
    assert args["ssl"] == "require"
    assert args["statement_cache_size"] == 0
