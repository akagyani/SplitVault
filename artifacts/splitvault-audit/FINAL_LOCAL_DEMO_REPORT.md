# SplitVault — Final Local Demo Restoration & Linux Environment Report

**Generated:** `2026-12-12`  
**Live Frontend URL (Kept Running):** `http://localhost:3000/` (`next start`, background `task-712` — **HTTP 200 verified**)  
**Local Blockchain (`Anvil` on `127.0.0.1:8545`, Chain ID `84532`):** **BLOCKED (`BLK-04`)** — Local blockchain restoration could **not** complete due to host OS security & elevation prerequisites.

---

## 1. Environment Discovery Summary ([final-local-demo-env.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-local-demo-env.log), [final-local-demo-prereq.log](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/logs/final-local-demo-prereq.log))

| Check | Observed Value |
| --- | --- |
| **Operating System** | `Microsoft Windows 11 Home` (`Version 10.0.26300`, Build `26300`, 64-bit) |
| **Privilege / UAC Token** | `IS_ADMIN=False` (`Mandatory Label\Medium Mandatory Level`; `BUILTIN\Administrators` = `Group used for deny only`) |
| **Virtualization Telemetry** | `HypervisorPresent=True`, `HvHost=Running`, `VirtFirmware=False`, `SLAT=False` |
| **WSL / Ubuntu** | **Not installed** — `wsl.exe --version`, `--status`, `-l -v` all report `The Windows Subsystem for Linux is not installed`; `LxssManager` and `WSLService` do not exist (`OpenService FAILED 1060`); `Get-AppxPackage` for SubsystemForLinux / Ubuntu / Debian returned none |
| **Docker Desktop** | Binary present (`%LOCALAPPDATA%\Programs\DockerDesktop`, client `29.10.1`, context `desktop-linux`), daemon **not running** (`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`), and depends on WSL2 |
| **Windows Tools Present** | Node.js `v24.21.0`, Python `3.14.8` (+ Python `3.12.10` in `backend/.venv`), Git `2.56.0.windows.2`, Git Bash (`MINGW64_NT-10.0-26300`, Win32 PE only — not a Linux kernel/ELF environment) |
| **Host Security Block** | `Microsoft-Windows-CodeIntegrity/Operational` Event ID `3077` (`Policy ID:{0283ac0f-fff1-49ae-ada1-8a933130cad6}`) blocks unsigned `anvil.exe` (`SHA256 DD5866E5293254AEABE9B0556F1052F84110DD362FB4E578E2529B7F8797302A`) and `_regex.cp312-win_amd64.pyd` (`SHA256 EA7DAED7CB7A459ADA97FB0675485133F2CAE95F1EE4BA3A6FD6A057B294732C`) |

---

## 2. Exact Blocker Preventing Linux / Anvil Recovery

1. **WSL2 Ubuntu is not installed**, and installing WSL or enabling `Microsoft-Windows-Subsystem-Linux` / `VirtualMachinePlatform` requires an elevated **Administrator** UAC session (`IS_ADMIN=False`, `Medium Mandatory Level`).
2. **Docker Desktop Linux Engine (`desktop-linux`) is stopped** and requires WSL2.
3. **Host Code Integrity (`Policy ID:{0283ac0f-fff1-49ae-ada1-8a933130cad6}`, Event ID `3077`)** blocks executing Windows-native `anvil.exe` and `backend/.venv` `_regex.pyd` (`eth_abi`/`web3`).

Per policy, no security controls were weakened or bypassed, and local blockchain restoration is explicitly marked **`BLOCKED`** rather than claimed operational.

---

## 3. Exact Verified Counts ([FINAL_TEST_RESULTS.csv](file:///C:/Users/Drishaant%20Sarkar/Downloads/SplitVault-main/SplitVault-main/artifacts/splitvault-audit/FINAL_TEST_RESULTS.csv) — `148` Rows)

- **`PASS`: `143`**
- **`FAIL`: `1`** (`FE-AUDIT-01` — upstream transitive `zod@3.22.4` advisory `GHSA-mrhx-c7xc-m3w5`, LOW / UNEXPLOITABLE in `W3mFrameSchema.js`)
- **`BLOCKED`: `4`** (`BLK-01` Privy App ID unset; `BLK-02` funded Base Sepolia key unset; `BLK-03` 5 backend `eth_abi` pytest suites `_regex.pyd` blocked; `BLK-04` fresh `anvil.exe` restart blocked by Code Integrity Event ID `3077`)
- **`NOT RUN`: `0`**

---

## 4. Verified Local URLs & Process Status (Preserved Live)

| Service / Route | URL | Current Live Status |
| --- | --- | --- |
| **Next.js Application (Homepage + Dashboard Tabs: Group Pools, Mistake-proof Send, Recurring & Subscriptions)** | `http://localhost:3000/` | **RUNNING** (`next start`, `task-712`, `HTTP 200`; Demo Mode + `11/11` Playwright & `0` `axe-core` WCAG 2.1 AA violations verified) |
| **Merchant Charge API Endpoint** | `POST http://localhost:3000/api/demo-merchant/charge` | **REACHABLE** (safe `400`/`405`/`503 network` JSON handling verified) |
| **Local Anvil RPC (`84532`)** | `http://127.0.0.1:8545` | **NOT RUNNING (`BLOCKED` — `BLK-04`)** |

---

## 5. Administrator Prerequisites to Restore Full Linux Anvil + Backend Suite

Run the following from an **elevated Administrator PowerShell** (and reboot if prompted):
```powershell
# 1. Install WSL2 + Ubuntu (requires Administrator UAC approval)
wsl --install -d Ubuntu
```
Once Ubuntu opens and initializes, install Foundry, Node.js, and Python 3.12 inside Ubuntu and execute:
```bash
# Inside WSL2 Ubuntu:
curl -L https://foundry.paradigm.xyz | bash && source ~/.bashrc && foundryup

# Start Anvil (bound to loopback / WSL forwarding):
anvil --chain-id 84532 --host 127.0.0.1 --port 8545 &

# Deploy the four contracts to fresh Anvil and inspect printed addresses:
cd "/mnt/c/Users/Drishaant Sarkar/Downloads/SplitVault-main/SplitVault-main/SplitVault/contracts"
forge script script/DeploySplitVault.s.sol:DeploySplitVault --rpc-url http://127.0.0.1:8545 --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 --broadcast

# Run the complete Linux backend pytest suite + pip_audit:
cd "/mnt/c/Users/Drishaant Sarkar/Downloads/SplitVault-main/SplitVault-main/backend"
python3 -m venv .venv-linux && source .venv-linux/bin/activate
pip install --upgrade pip && pip install -e ".[dev]" pip-audit
python -m pytest -v
python -m pip_audit
```
*(Alternatively, keep Windows-native execution by having an administrator add a signed WDAC hash allow-rule for `anvil.exe` (`SHA256 DD5866E5293254AEABE9B0556F1052F84110DD362FB4E578E2529B7F8797302A`) and `_regex.cp312-win_amd64.pyd` (`SHA256 EA7DAED7CB7A459ADA97FB0675485133F2CAE95F1EE4BA3A6FD6A057B294732C`).)*
