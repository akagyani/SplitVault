# SplitVault smart contracts

Solidity 0.8.24 contracts for programmable payments on Base Sepolia. These are a
testnet prototype, not independently audited production contracts.

| Contract | Role |
|---|---|
| `src/DemoUSDC.sol` | Permissionless, six-decimal demo token; no cash value. |
| `src/GroupPoolEscrow.sol` | Collects funds for a vendor and supports pull refunds when a pool is cancelled or expires. |
| `src/ReversibleTransfer.sol` | Holds transfers in escrow during an undo window; the sender can cancel or release early. |
| `src/RecurringAllowance.sol` | Allows a designated payee to pull a capped payment per period until the payer revokes the mandate. |

## Local development

Install [Foundry](https://getfoundry.sh/) and run the following from this directory.
Install the pinned dependencies only if they are not already present:

```bash
forge install --no-git foundry-rs/forge-std@f3dae6e6ee381f25eb6a246f7da9b85c91a68219 OpenZeppelin/openzeppelin-contracts@cab19933c33c2ad1d4c7a84864a3601dddfd16f3
forge build
forge test -vvv
forge fmt --check
```

No RPC URL, private key, API credentials, or deployed contracts are required to
run the local tests.

## Test coverage areas

- `test/SplitVault.t.sol`: contract lifecycle, authorization, boundary conditions,
  exact refunds, settlement, allowance and balance failures, and fuzz tests.
- `test/SplitVaultAudit.t.sol`: adversarial token behavior, randomized flows,
  and stateful invariants over multiple pools, transfers and mandates.

Default configuration in `foundry.toml` runs 512 cases per fuzz test and 128
sequences of 64 handler calls per invariant check. Expected invalid charge
attempts assert the precise revert; unexpected handler reverts fail the suite.

Run the invariant suite alone:

```bash
forge test --match-contract SplitVaultInvariantTest -vv
```

For a deeper local run:

```bash
FOUNDRY_INVARIANT_RUNS=256 FOUNDRY_INVARIANT_DEPTH=128 forge test --match-contract SplitVaultInvariantTest -vv
```

PowerShell equivalent:

```powershell
$env:FOUNDRY_INVARIANT_RUNS = "256"
$env:FOUNDRY_INVARIANT_DEPTH = "128"
forge test --match-contract SplitVaultInvariantTest -vv
Remove-Item Env:FOUNDRY_INVARIANT_RUNS, Env:FOUNDRY_INVARIANT_DEPTH
```

The stateful model uses a fixed set of funded actors and the demo ERC-20.
It checks per-record and aggregate escrow accounting, payout/refund destinations,
and recurring charge totals, time limits and revocation. This is bounded testing,
not a formal proof or an independent security audit. Arbitrary ERC-20 behavior
(e.g. fee-on-transfer or rebasing tokens) is not supported by these assumptions.

## Deployment

The deployment script is `script/DeploySplitVault.s.sol`. See the
[testnet deployment guide](../README.md) for configuration. Use disposable
testnet credentials only, never real funds. CI does not broadcast transactions.
