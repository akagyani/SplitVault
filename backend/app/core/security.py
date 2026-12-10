"""Security helpers: address normalization, constant-time secret comparison, request hashing."""

import hashlib
import hmac
import json
import re
from typing import Any

ADDRESS_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
TX_HASH_RE = re.compile(r"^0x[0-9a-fA-F]{64}$")
DIGITS_RE = re.compile(r"^\d{1,78}$")


def normalize_address(address: str) -> str:
    """Validate and lowercase an EVM address."""
    cleaned = address.strip()
    if not ADDRESS_RE.match(cleaned):
        raise ValueError(f"Invalid EVM address: {address}")
    return cleaned.lower()


def constant_time_equals(a: str | None, b: str | None) -> bool:
    """Constant-time string comparison for shared service keys."""
    if not a or not b:
        return False
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def hash_request_payload(payload: Any) -> str:
    """Deterministic SHA-256 hex digest of a JSON-serializable payload."""
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
