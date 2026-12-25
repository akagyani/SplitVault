"""Structured application logging with defensive secret redaction."""

import logging
import re
import sys
from typing import Any

import structlog

_HEX_KEY_RE = re.compile(r"(?<![A-Za-z0-9])(?:0x)?[0-9a-f]{64}(?![A-Za-z0-9])", re.IGNORECASE)
_BEARER_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", re.IGNORECASE)
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
_AUTH_RE = re.compile(r"((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]+", re.IGNORECASE)
# RPC API tokens often live in URL paths or query strings rather than userinfo.
_URL_RE = re.compile(r"""\b(?:https?|wss?|postgres(?:ql)?(?:\+[a-z0-9_]+)?|rediss?)://[^\s"'<>]+""", re.IGNORECASE)
_SENSITIVE_KEYS = frozenset(
    {
        "authorization", "proxy_authorization", "cookie", "set_cookie",
        "headers", "request_body", "response_body", "query_string",
        "api_key", "x_api_key", "access_token", "refresh_token", "id_token",
        "internal_service_key", "x_internal_service_key", "cron_secret",
        "privy_app_secret", "privy_did", "email",
        "demo_merchant_private_key", "keeper_private_key", "private_key",
        "database_url", "database_direct_url", "postgres_password",
        "base_sepolia_rpc_url", "base_sepolia_rpc_fallback_url",
        "secret", "token", "password", "exc_info", "stack_info",
    }
)


def _redact_value(value: Any) -> Any:
    if isinstance(value, str):
        redacted = _BEARER_RE.sub(r"\1[REDACTED_JWT]", value)
        redacted = _JWT_RE.sub("[REDACTED_JWT]", redacted)
        redacted = _AUTH_RE.sub(r"\1[REDACTED_TOKEN]", redacted)
        redacted = _URL_RE.sub("[REDACTED_URL]", redacted)
        return _HEX_KEY_RE.sub("[REDACTED_HEX64]", redacted)
    if isinstance(value, dict):
        return {
            k: (
                "[REDACTED]"
                if str(k).lower().replace("-", "_") in _SENSITIVE_KEYS
                else _redact_value(v)
            )
            for k, v in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_redact_value(item) for item in value]
    if isinstance(value, BaseException):
        return type(value).__name__
    return value


def redact_secrets(_logger: Any, _method_name: str, event_dict: dict[str, Any]) -> dict[str, Any]:
    """Redact recognized sensitive fields/patterns; avoid logging raw payloads."""
    return _redact_value(event_dict)


def configure_logging(level: str = "INFO") -> None:
    """Configure structlog JSON logging for API and worker processes."""
    configured = getattr(logging, level.upper(), logging.INFO)
    log_level = configured if isinstance(configured, int) else logging.INFO
    logging.basicConfig(format="%(message)s", stream=sys.stdout, level=log_level)

    # Our request middleware replaces Uvicorn's raw URL access log. Suppress
    # routine HTTP client/RPC debug logging, which can include credential URLs.
    logging.getLogger("uvicorn.access").disabled = True
    for name in ("httpx", "httpcore", "web3", "aiohttp.client", "sqlalchemy.engine"):
        logging.getLogger(name).setLevel(max(log_level, logging.WARNING))

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.stdlib.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            redact_secrets,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(log_level),
        context_class=dict,
        logger_factory=structlog.PrintLoggerFactory(),
        cache_logger_on_first_use=False,
    )


def get_logger(name: str) -> structlog.stdlib.BoundLogger:
    """Return a structured logger bound with module name."""
    return structlog.get_logger(module=name)
