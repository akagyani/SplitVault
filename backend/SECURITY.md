# SplitVault Backend — Security Controls

1. **Privy JWT Verification (`app/services/auth/privy_service.py`):**
   - Verifies ES256 signatures against Privy's JWKS, asserting `iss == "privy.io"`, `aud == PRIVY_APP_ID`, `exp`, and `sub` (`did:privy:...`).
   - Resolves wallet ownership from Privy's server API (`/api/v1/users/{did}`); client-supplied addresses are never trusted.
2. **Authorization & Ownership:**
   - Transfers, mandates, and receipts are strictly filtered by `verified_wallets`.
   - `MerchantPaymentService` verifies `mandate.payee == DEMO_MERCHANT_ADDRESS` on-chain before signing.
3. **Replay, Idempotency & Rate Limiting:**
   - `Idempotency-Key` stored in `idempotency_keys` (`409 idempotency-conflict` on payload mismatch).
   - Concurrent in-flight lock via `merchant_charge_jobs` (`409 duplicate-transaction`).
   - PostgreSQL-backed rate limits (`12 req / 60s` on `merchant:charge`).
4. **Input Validation & SQL Injection:**
   - Pydantic v2 regex validation (`^0x[0-9a-fA-F]{40}$`, `^\d{1,78}$`), parameterized SQLAlchemy ORM queries, and structured `400 bad-request` error responses.
5. **Secrets, RLS & Logging:**
   - All secrets use `SecretStr` and env vars; `structlog` redacts `Authorization`, `private_key`, JWTs, and 32-byte hex keys.
   - Supabase PostgreSQL RLS is enabled on all 13 tables in `0001_initial_schema.py`.
