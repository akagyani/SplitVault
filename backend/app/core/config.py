"""Environment-driven application configuration."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_SEPOLIA_CHAIN_ID = 84532


class Settings(BaseSettings):
    """Typed runtime settings loaded from environment variables."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    environment: Literal["local", "staging", "production"] = "local"
    log_level: str = "INFO"
    cors_origins: str = "http://localhost:3000"

    # Process-local API admission budgets (fixed 60-second windows).
    api_rate_peer_per_minute: int = Field(default=120, ge=1, le=100_000)
    api_rate_sensitive_per_minute: int = Field(default=30, ge=1, le=100_000)
    api_rate_global_per_minute: int = Field(default=2400, ge=1, le=1_000_000)
    api_rate_max_peers: int = Field(default=4096, ge=1, le=65_536)
    api_max_body_bytes: int = Field(default=65_536, ge=1024, le=1_048_576)
    api_body_timeout_seconds: float = Field(default=10.0, gt=0, le=120)

    # Database (Supabase PostgreSQL / asyncpg)
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/splitvault"
    database_direct_url: str | None = None

    # Base Sepolia
    chain_id: int = BASE_SEPOLIA_CHAIN_ID
    base_sepolia_rpc_url: str = "https://sepolia.base.org"
    base_sepolia_rpc_fallback_url: str | None = None
    # Indexer settings
    enable_embedded_indexer: bool = False
    rpc_timeout_seconds: float = 10.0
    indexer_start_block: int = Field(default=0, ge=0)
    indexer_confirmations: int = Field(default=2, ge=0)
    # Legacy environment compatibility; unsafe blind rollback is no longer used.
    indexer_reorg_lookback: int = 12
    indexer_batch_blocks: int = Field(default=2000, ge=1)
    indexer_poll_seconds: float = Field(default=4.0, gt=0)

    # Deployed contract addresses (never hardcoded)
    demo_usdc_address: str | None = None
    group_pool_address: str | None = None
    reversible_transfer_address: str | None = None
    recurring_allowance_address: str | None = None

    # Privy authentication
    privy_app_id: str | None = None
    privy_app_secret: SecretStr | None = None
    privy_jwks_url: str | None = None

    # Server-side signers & internal service auth
    demo_merchant_private_key: SecretStr | None = None
    keeper_private_key: SecretStr | None = None
    internal_service_key: SecretStr | None = None
    cron_secret: SecretStr | None = None

    @field_validator("database_url", "database_direct_url", mode="before")
    @classmethod
    def _normalize_db_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if cleaned.startswith("postgres://"):
            return "postgresql+asyncpg://" + cleaned[len("postgres://") :]
        if cleaned.startswith("postgresql://"):
            return "postgresql+asyncpg://" + cleaned[len("postgresql://") :]
        return cleaned

    @field_validator(
        "demo_usdc_address",
        "group_pool_address",
        "reversible_transfer_address",
        "recurring_allowance_address",
        mode="before",
    )
    @classmethod
    def _normalize_optional_address(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned.lower() if cleaned else None

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def effective_jwks_url(self) -> str | None:
        if self.privy_jwks_url:
            return self.privy_jwks_url.strip()
        if self.privy_app_id:
            return f"https://auth.privy.io/api/v1/apps/{self.privy_app_id}/jwks.json"
        return None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings instance."""
    return Settings()
