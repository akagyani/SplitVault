# Local simulation preview — verification record

**Date:** 2026-12-26. **Baseline:** `5f09ff404ff90252081e5140cf58310e0b36d7ec` (main), plus the proposed Phase 19 changes. These captures document that local build, not a hosted deployment or a live Base Sepolia transaction. Re-run the checks against the exact merged revision before publishing a deployment URL.

## Evidence

| Check | Local result |
| --- | --- |
| Dedicated production build | Passed; five static pages generated, dynamic merchant route retained with an explicit denial |
| Conflicting build configuration | Rejected; conflicting variable names reported without values |
| Lint and TypeScript checks | Passed |
| Chromium browser suite, including optional screenshot capture | 14 passed on the final run |
| Simulation onboarding | No external requests observed; UI identified itself as Local demo |
| Merchant adapter in dedicated demo build | HTTP 403, `demo-only`, `Cache-Control: no-store` |
| Endpoint verification with contradictory runtime flag and fictional backend settings | Passed; already-built preview still denied the request |
| Escrow, reversible transfer, recurring charge, receipts and mobile navigation | Covered by the existing simulation regression scenarios |

Local verification used Node 24.24.0, npm 11.21.3 and Chromium 158.0.8127.0, with already-installed dependencies matching the unchanged lockfile. GitHub CI targets Node 22 and installs its browser/dependencies separately; confirm the new branch's CI before merging. No fresh dependency audit, backend test run or Foundry run was performed for this documentation and frontend change. Refer to the [readiness review](../PRODUCTION_READINESS.md) for the broader release gates.

## Reviewed screenshots

All three PNGs were captured from the local production preview using fictional inputs. They contain simulated balances and no live account credentials.

| Screenshot | Scene | Resolution |
| --- | --- | --- |
| [Landing](screenshots/landing-desktop.png) | Local demo entry | 1440 × 998 |
| [Group pool](screenshots/group-pool-desktop.png) | One of four shares paid; simulated balance | 1440 × 1781 |
| [Mobile undo](screenshots/undo-mobile.png) | Simulated reversible transfer marked Undone | 375 × 2868 |

![SplitVault simulation landing page](screenshots/landing-desktop.png)

The first screenshot-capture attempt was obstructed by notifications on a narrow viewport, although all 13 functional checks passed. The final run dismissed notifications and captured the verified undo result at phone width. The fixed navigation appears at the viewport boundary in the long full-page mobile image. This capture adjustment does not fix potential mobile toast overlap; test that separately before a public trial.

## What remains unverified

No public URL, hosting configuration, live wallet authentication, onchain settlement or testnet recovery was verified. At capture time, the existing dependency advisory, licensing decision and release gates were open. Phase 21 subsequently merged the MIT License; the dependency advisory and other release gates remain open. These images are not proof of production security or real-value payment capability.

Follow [demo deployment](DEMO_DEPLOYMENT.md) to reproduce the checks and prepare a restricted preview; follow [the walkthrough](DEMO_WALKTHROUGH.md) for the simulated flows.
