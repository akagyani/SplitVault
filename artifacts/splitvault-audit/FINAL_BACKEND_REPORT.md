# SplitVault — Final Backend Verification Report

**Workspace:** `backend/` (`splitvault-backend 0.1.0`)  
**Python Environment Verified:** `backend/.venv` (Python `3.12.10`, `pytest 9.2.0`, `pytest-asyncio 1.5.0`)

---

## 1. Linux Execution Environment Check
Checked all local Linux/container options on this Windows host:
- `wsl.exe --status` / `wsl.exe -l -v`: **Not available** (`The Windows Subsystem for Linux is not installed`).
- Docker / Podman: **Not available** (`docker.exe` absent, `com.docker.service` not present, `podman` not installed).
- Git / GitHub CLI: **Not available** (`.git` absent — extracted ZIP archive; `gh` CLI not installed).

---

## 2. Executed Backend Verification (`PASS`)
- **Executable Tests (`13 passed, 1 warning in 3.59s` — `final-release-backend-pytest.log`):**
  - `tests/test_auth.py` (3/3 PASS): Privy ES256 JWT authentication, expiry/audience checks, verified wallet requirement.
  - `tests/test_repositories.py` (4/4 PASS): Alembic SQLite async migration, multi-wallet identity links, pools/transfers/mandates/receipts repositories, persistent DB rate limit & idempotency.
  - `tests/test_security_and_schemas.py` (6/6 PASS): address normalization, constant-time compare, secret redaction, uint256 schema enforcement, deterministic payload hashing, Supabase pooler SQLAlchemy config.
- **`pip_audit` (`PASS` — `final-release-pip-audit.log`):** `No known vulnerabilities found` across all runtime and `pytest 9.2.0` dev dependencies.

---

## 3. Blocked Backend Modules (`BLK-03` — `BLOCKED`)
Full suite command (`backend\.venv\Scripts\python.exe -m pytest -v`, `final-release-backend-pytest-all.log`) failed collection on 5 modules (`5 errors during collection in 4.73s`) because Windows Application Control blocks unsigned `_regex.pyd` imported by `parsimonious -> eth_abi -> eth_account/web3`:
1. `tests/test_api.py` (1 test: `test_api_end_to_end_flows`)
2. `tests/test_base_sepolia_integration.py` (1 test: `test_live_base_sepolia_chain_id_and_block`)
3. `tests/test_blockchain.py` (2 tests: `test_provider_rejects_wrong_chain_id`, `test_contract_read_service_reads_and_verifies_receipt`)
4. `tests/test_e2e_workflows.py` (2 tests: `test_e2e_multi_user_pools_transfers_mandates_and_recovery`, `test_security_audit_sql_injection_cors_and_error_redaction`)
5. `tests/test_indexer_and_merchant.py` (9 tests: merchant charge lifecycle, unauthorized/inactive/period/cap rejections, idempotency replay, concurrent transaction rejection, RPC failure state, 4-contract event indexing)

These 15 test functions remain explicitly marked **`BLOCKED`**.

---

## 4. Reproducible Linux CI Workflow Added
Created [`.github/workflows/backend-tests.yml`](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/.github/workflows/backend-tests.yml) targeting `ubuntu-latest` with Python `3.12` to run:
```bash
cd backend
python -m pip install --upgrade pip
pip install -e ".[dev]" pip-audit
python -m pytest -v
python -m pip_audit
```
Because this workspace has no `.git` remote or CI runner credentials, triggering this workflow remotely is deferred to the repository owner after pushing to GitHub.
