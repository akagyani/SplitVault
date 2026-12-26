# Draft — SplitVault v0.1.0-rc.1 (proposed)

**Do not publish as-is.** No tag or release exists as a result of this document. The proposed version is subject to maintainer approval and conflict checks. Replace placeholders only with verified evidence after the [release gate](RELEASE_GATE.md) is closed for the intended distribution scope.

## What this candidate explores

SplitVault is a testnet research prototype for programmable group escrow, configurable undo windows and recurring spending caps. This candidate is intended for isolated development and a credential-free simulation. It is not an independently audited payment service.

### Highlights

- Next.js/TypeScript dashboard with dedicated local simulation and reviewed demo screenshots.
- Group settlement/refund, reversible transfer and recurring allowance flows with off-chain receipt labels in simulation.
- FastAPI, async SQLAlchemy, PostgreSQL/Alembic, atomic blockchain indexing, bounded API admission, authenticated merchant endpoints, signer constraints and reconciliation tooling.
- Foundry contract unit, fuzz and stateful invariant tests.
- CI for frontend browser tests, backend tests/audit, Docker smoke, contract checks and dependency review.
- Versioned backend candidate export and verification tooling; no registry publication by default.

### Candidate evidence — fill after verification

| Item | Evidence |
| --- | --- |
| Reviewed commit and tag | Pending |
| Strict release preflight | Pending |
| Backend image archive, checksum, migration revision | Pending |
| Simulation preview URL and verification | Pending / omit if not hosted |
| Testnet addresses and transaction evidence | Pending / omit if simulation-only |
| License and notices | MIT for project-owned code/documentation; verify final asset notices and merged source |

### Known limitations

- Open Zod advisory tracked in issue #20 at time of drafting; release remains blocked until it is resolved and compatible wallet flows are tested.
- The project-owned software and documentation are MIT-licensed; exact release asset distribution and publication still require review.
- Testnet wallet authentication, recovery, contract verification and finality need end-to-end evidence before a live trial.
- No mainnet or real funds; independent contract and application security review still required for any real-value consideration.

For setup, see the [README](../README.md) and [demo verification guide](DEMO_DEPLOYMENT.md). For issues, use the contributor guide; report security concerns privately via [SECURITY.md](../SECURITY.md).
