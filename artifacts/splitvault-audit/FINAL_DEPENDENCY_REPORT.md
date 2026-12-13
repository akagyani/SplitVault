# SplitVault — Final Dependency Security Report

## 1. Frontend Dependencies (`SplitVault/frontend/`) — `FE-AUDIT-01` (`FAIL`, Residual Risk: LOW / UNEXPLOITABLE)

### Clean Install & Audit Execution
- `npm.cmd ci` succeeded cleanly (`added 733 packages, audited 740 packages`, `final-release-npm-ci.log`).
- `npm.cmd audit` reported **`10 high severity vulnerabilities`** (`exit 1`, `final-release-npm-audit.log`), all stemming from one transitive dependency advisory on `zod <4.6.6`.
- Note: Previously resolved advisories (`postcss` 4 advisories, `ws` DoS advisory, `@stripe/stripe-js` removal, and `viem` upgrade) remain at **`0` vulnerabilities**.

### Complete `zod` Dependency Tree (`final-release-npm-ls-zod.log`)
- `@privy-io/react-auth@3.53.1` *(latest on npm)*
  - `@privy-io/are-addresses-equal@0.0.18 -> viem@2.57.17 -> abitype@1.2.3 -> zod@3.22.4`
  - `@walletconnect/ethereum-provider@2.26.0 -> @reown/appkit@1.8.19 -> @reown/appkit-wallet@1.8.19 -> zod@3.22.4` *(also `@reown/appkit-controllers`, `@reown/appkit-pay`, `@reown/appkit-scaffold-ui`, `@reown/appkit-ui`, `@reown/appkit-utils`)*
  - `viem@2.57.17 -> abitype@1.2.3 -> zod@3.22.4`
- `ox@0.8.9 -> abitype@1.3.0 -> zod@3.22.4`
- `viem@2.58.13 -> abitype@1.2.3 -> zod@3.22.4`
-*(Note: `@coinbase/cdp-sdk@1.64.0`, `@x402/core@2.33.0`, and `@x402/evm@2.33.0` already resolve cleanly to `zod@4.6.7`.)*

### Advisory Analysis (`GHSA-mrhx-c7xc-m3w5`) & Upstream Check
- **Advisory:** `zod <4.6.6` can exhaust memory when validating untrusted oversized constrained collections.
- **Affected Code Path:** Inspected `SplitVault/frontend/node_modules/@reown/appkit-wallet/dist/esm/src/W3mFrameSchema.js`: `@reown/appkit-wallet` uses `zod` only for internal Reown Web3Modal embedded social frame schemas (`W3mFrameSchema`), which SplitVault does not activate (`LiveWeb3Provider.tsx` restricts `loginMethods: ["email", "google"]` with `showWalletLoginFirst: false`, and Demo Mode does not mount `LiveWeb3Provider` at all).
- **Upstream Availability Checked (`npm view`):**
  - `@privy-io/react-auth@3.53.1` is `latest`.
  - `@walletconnect/ethereum-provider@2.26.1` (`latest`) still depends on `@reown/appkit@1.8.19`.
  - Both `@reown/appkit-wallet@1.8.19` and `@reown/appkit-wallet@2.0.0` strictly pin `"zod": "3.22.4"` (exact version pin).
  - Running `npm audit fix --force` downgrades `@privy-io/react-auth` to `2.19.2`, which breaks Privy v3 `SmartWalletsProvider`; forcing `zod@^4.6.7` via `overrides` risks runtime breakage in Zod v3 consumers (`@reown/appkit-wallet` / `abitype`).
- **Decision:** Keep current working dependency versions cleanly tested, monitor upstream `@reown/appkit-wallet` / `@privy-io/react-auth` for a non-v3 `zod` update, and retain `FE-AUDIT-01` honestly as `FAIL` (**LOW / UNEXPLOITABLE**).

---

## 2. Backend Python Dependencies (`backend/`) — `PY-AUDIT-01` (`PASS`)
- Updated `backend/pyproject.toml` constraints to `"pytest>=9.0.3,<10.0.0"` and `"pytest-asyncio>=0.24.0,<2.0.0"`.
- Upgraded `backend/.venv` (Python 3.12.10) to `pytest 9.2.0` and `pytest-asyncio 1.5.0`.
- Re-ran `backend\.venv\Scripts\python.exe -m pip_audit --cache-dir "%TEMP%\pip_audit_cache_312"` (`final-release-pip-audit.log`):
  - **Result:** **`No known vulnerabilities found`** (`splitvault-backend 0.1.0` local editable metadata skipped by PyPI lookup).
