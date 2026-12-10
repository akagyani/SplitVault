"""Structured logging with automatic redaction of secrets, JWTs, and private keys."""

import logging
import re
import sys
from typing import Any

import structlog

_HEX_KEY_RE = re.compile(r"0x[0-9a-fA-F]{64}")
_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+", re.IGNORECASE)
_SENSITIVE_KEYS = frozenset(
    {
        "authorization",
        "x-internal-service-key",
        "privy_app_secret",
        "demo_merchant_private_key",
        "keeper_private_key",
        "private_key",
        "secret",
        "token",
        "password",
    }
)


def _redact_value(value: Any) -> Any:
    if isinstance(value, str):
        redacted = _BEARER_RE.sub(r"\1[REDACTED_JWT]", value)
        return _HEX_KEY_RE.sub("[REDACTED_HEX64]", redacted)
    if isinstance(value, dict):
        return {
            k: ("[REDACTED]" if str(k).lower() in _SENSITIVE_KEYS else _redact_value(v))
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [_redact_value(item) for item in value]
    return value


def redact_secrets(_logger: Any, _method_name: str, event_dict: dict[str, Any]) -> dict[str, Any]:
    """Structlog processor that strips secrets, JWTs, and 32-byte hex keys."""
    return _redact_value(event_dict)


def configure_logging(level: str = "INFO") -> None:
    """Configure structlog JSON logging for API and worker processes."""
    log_level = getattr(logging, level.upper(), logging.INFO)
    logging.basicConfig(format="%(message)s", stream=sys.stdout, level=log_level)

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.stdlib.add_log_level,
            structlog.processors.TimeStamper(fmt="iso"),
            redact_secrets,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(log_level),
        context_class=dict,
        logger_factory=structlog.PrintLoggerFactory(),
        cache_logger_on_first_use=True,
    )


def get_logger(name: str) -> structlog.stdlib.BoundLogger:
    """Return a structured logger bound with module name."""
    return structlog.get_logger(name)
