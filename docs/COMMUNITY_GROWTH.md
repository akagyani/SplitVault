# SplitVault community growth and launch playbook

Maintainer working plan • updated 27 December 2026

## Audience and differentiator

Prioritize developers learning Solidity/Foundry, payment UX designers, embedded-wallet builders, Base Sepolia developers and hackathon teams. SplitVault demonstrates three related payment controls in one interface: shared escrow, cancellation before settlement and period-limited mandates. The credential-free local simulation is the lowest-friction way to understand the product; the backend and contract tests support technical review.

The public repository had **1 star, 0 forks, no topics, no homepage and no GitHub release** at the Phase 18 review. On 27 December 2026, a Phase 22 repository metadata check still showed one star, zero forks, no topics, empty homepage and no published releases; GitHub recognized the merged MIT license. These are observed baselines, not growth targets. Read the [current repository](https://github.com/akagyani/SplitVault) for up-to-date values. No verified public demo was found in either review. The [MIT license](../LICENSE) for project-owned software and associated documentation is now on main; third-party notices and public deployment gates still apply. The Phase 17 checks passed, but the existing frontend advisory is still tracked in [issue #20](https://github.com/akagyani/SplitVault/issues/20).

**Why developers may star:** a demonstrable payment UX pattern, readable contract examples, reproducible local flows, explicit safety limits and tests. **Why they may leave:** no hosted demo, remaining third-party asset/notice review, dependency advisory, incomplete testnet verification, or an overhyped description. Fix those gaps before pursuing broad reach.

## Before external launch

Use the [maintainer release gate](RELEASE_GATE.md) and draft release notes only after the appropriate gates close.

- [x] Maintainer confirmed rights-holder approval and adopted MIT for project-owned software and documentation.
- [ ] Verify third-party notices and distribution permissions for the exact release assets.
- [ ] Resolve or document the wallet dependency advisory according to the [readiness gates](../PRODUCTION_READINESS.md); no public testnet launch with unclosed required gates.
- [ ] Review tracked artifacts for secrets, protect main and confirm required CI checks.
- [ ] Run the [local walkthrough](DEMO_WALKTHROUGH.md) from a fresh checkout and capture sanitized screenshots/video.
- [ ] Apply the [repository description, topics and preview](BRAND.md#maintainer-only-github-about-settings).
- [ ] Verify the intended hosted URL with a keyboard, phone-width view and a signed-out browser; make local simulation versus testnet clear. Do not promise a public deployment before it exists.
- [ ] Run release-candidate checks as described in [deployment](../DEPLOYMENT.md) and document the precise version/source SHA and safety limitations.
- [ ] Review the support load and have one maintainer responsible for issue triage and private vulnerability reports.

A modest technical feedback request about the current local simulation is reasonable now if clearly described. Retain applicable third-party notices; finish any remaining artifact and asset review before distributing release artifacts. No mainnet, real money, guaranteed gasless execution, unconditionally reversible payment or independent security-audit claims.

## Starter issue backlog

These are proposed titles, not existing issues. Search for duplicates, confirm applicable notices and maintainer capacity, and create only scoped issues after agreement. Suggested labels: `documentation`, `good first issue`, `help wanted`, `testing`. Keep authentication, signing, contract economics and migrations out of beginner assignments.

| Proposed issue | Relevant files | Acceptance criteria | Suggested effort |
| --- | --- | --- | --- |
| Document Windows and Linux demo setup | [README](../README.md), [walkthrough](DEMO_WALKTHROUGH.md) | A fresh checkout can start simulation with no secrets; note platform-specific commands | 1–2 h |
| Add clear simulated receipt screenshot | [walkthrough](DEMO_WALKTHROUGH.md) | Current SHA, off-chain marker visible, sanitized desktop and mobile captures | 1–2 h |
| Reproduce keyboard focus return on mobile | [UX checklist](../SplitVault/frontend/UX_CHECKLIST.md), [demo tests](../SplitVault/frontend/e2e/demo.spec.ts) | Record expected versus actual focus behavior; add regression if missing | 2–4 h |
| Improve invalid form input guidance | [demo tests](../SplitVault/frontend/e2e/demo.spec.ts), [frontend components](../SplitVault/frontend/src/components/) | Reproduce one unclear validation state, improve copy, add a test | 2–4 h |
| Document benchmark flags and caveats | [benchmark](../backend/benchmarks/read_api.py), [operations](../backend/OPERATIONS.md) | Repeatable invocation, workload, sample size, no invented capacity claims | 1–2 h |
| Clarify readiness and liveness troubleshooting | [backend guide](../backend/README.md), [operations](../backend/OPERATIONS.md) | Example healthy and unavailable responses; no secret-bearing logs | 1–3 h |
| Explain pool refund/finalization examples | [contract tests](../SplitVault/contracts/test/SplitVault.t.sol), [contract README](../SplitVault/contracts/README.md) | Match contract behavior, include settlement and expired/refund distinction | 2–3 h |
| Add a single missing simulated failure-state test | [demo tests](../SplitVault/frontend/e2e/demo.spec.ts) | Reproduce one scenario not already covered; browser assertion guards regression | 2–4 h |

Start with the three [reviewed issue drafts](STARTER_ISSUES.md), each with context, scope, acceptance criteria and validation steps. Phase 22 found no matching open issues; recheck for duplicates before publishing. Do not open duplicates just to increase activity.

## Draft launch copy

These are templates for the maintainer to publish only after the relevant readiness and licensing checks, with the verified demo URL substituted if available. The current repository URL is https://github.com/akagyani/SplitVault. The text is intentionally transparent about the simulation and testnet scope. Do not copy all the posts into every community, and do not claim a verified hosted URL before checking it.

### LinkedIn

What if a payment interface made escrow, mistakes and recurring spending easier to reason about?

SplitVault started as a CODE RELAY 5.0 Web3 prototype. It explores three payment workflows: group escrow that settles when a target is reached, transfers that can be cancelled before settlement, and recurring mandates with spending caps and revocation.

We've been improving contract and backend regression tests, CI, deployment reproducibility, accessibility and documentation. You can explore the simulation locally without a live wallet. The project targets Base Sepolia; it isn't a real-money or independently audited protocol.

If you're building Web3 payment interfaces, I'd love feedback on the cancellation flow, refund states and onboarding experience.

Repository: https://github.com/akagyani/SplitVault

### Reddit (choose one relevant programming or Ethereum development community)

**Title:** Feedback wanted: a testnet payment UX prototype with escrow, undo windows and spending caps

We built SplitVault to explore whether familiar payment controls can be expressed through smart contracts. There's a no-credential local simulation plus Solidity contracts, a Next.js client and a FastAPI service targeting Base Sepolia. No real funds or production guarantees.

The questions I'm investigating: Is the distinction between a pending and finalized payment obvious? Is the pool refund state understandable? Does the recurring mandate UX make its spending cap and revocation clear?

The setup, tests and known limitations are in the repo: https://github.com/akagyani/SplitVault. Please share technical feedback, including what doesn't work. If the community disallows project posts, use the approved feedback thread or don't post.

### Show HN — only when independently tryable

**Title:** Show HN: SplitVault – exploring reversible and group payments in a testnet demo

I'm working on SplitVault, a small prototype of payment controls: group escrow, cancellation before a transfer settles, and recurring spending caps. The demo is deliberately off-chain; there is no wallet sign-up or real-money transfer in the simulation.

Try it: [verified interactive demo URL]

Code and walkthrough: https://github.com/akagyani/SplitVault

I would appreciate feedback on showing funds in escrow, time-limited cancellation and what a revoked mandate actually means. The contracts target Base Sepolia and have not been independently audited. I'm available to answer questions about the implementation and tradeoffs.

Do not submit until the demonstration is easy to try and the maintainer is available to discuss it; follow [Show HN rules](https://news.ycombinator.com/showhn.html). No requested upvotes.

### X launch thread

1. Split expenses. Stay in control. SplitVault is a testnet research prototype exploring three programmable payment workflows.
2. Group escrow: contribute toward a shared target; understand settlement and refund states.
3. Undo window: cancel while a transfer is still pending. Once settled, it's not a reversal guarantee.
4. Recurring mandates: set a period cap and revoke future permissions once confirmed.
5. We built a local simulation with no real funds or wallet setup. Next.js, Solidity/Foundry and FastAPI power the project; Base Sepolia is the live target.
6. Feedback welcome, especially on the UX and tests. Not independently audited, not for real-money use. https://github.com/akagyani/SplitVault

### Five technical article ideas

| Article | Evidence to include |
| --- | --- |
| All-or-nothing escrow: settlement versus refund in Solidity | GroupPoolEscrow source and corresponding tests; do not claim audit |
| Why a pending transfer is not a reversible settled transfer | ReversibleTransfer state machine, undo and finalization tests |
| Designing a revocable recurring payment mandate | RecurringAllowance permissions/period limits and simulated revoke state |
| Merchant charges and failure recovery across blockchain and SQL | Reservation, idempotency, signer nonce and reconciliation tests; explain remaining finality limitations |
| Making a Web3 prototype reproducible with Foundry, FastAPI and browser CI | CI paths, local walkthrough, smoke checks, source SHA; no invented performance figures |

### 90-second demo video

| Time | Screen/action | Narration |
| --- | --- | --- |
| 0–10 s | Launch screen with local-demo marker | “SplitVault explores three controls for programmable payments. This is a simulated demo, not real-money payment.” |
| 10–28 s | Create four-way pool, pay share, cancel and refund | “A shared target makes contributions and refund states visible.” |
| 28–47 s | Reversible send, show pending, undo | “The cancellation window applies only before settlement.” |
| 47–65 s | Create cap, charge and revoke | “A period limit and revocation make future charge permissions easier to inspect.” |
| 65–78 s | Receipt and off-chain badge; narrow layout | “Simulated receipts are not blockchain proof. The live implementation targets Base Sepolia.” |
| 78–90 s | README, source paths and readiness document | “Try the local demo and share specific feedback on state clarity, tests or docs. No real funds.” |

Record actual application steps after checking [the walkthrough](DEMO_WALKTHROUGH.md). The social preview is not an application recording.

## First 30 days

These dates are relative to approval and readiness, not a promise that release gates will close within 30 days.

| Days | Work | Success evidence |
| --- | --- | --- |
| 1–3 | Update About and topics, adopt preview, measure baseline, verify local install | Settings verified, two fresh setup attempts logged |
| 4–7 | Verify applicable license notices; address open security gates, select 2–3 starter tasks | Maintainer decision documented, no unresolved high-severity item ignored |
| 8–14 | Capture current walkthrough, verify accessible demo, request feedback from a handful of developers | Record user friction and reproducible defects; fix top issues |
| 15–21 | Publish one substantive technical article on DEV.to or Hashnode; share where community rules allow | Repository referral, useful questions or issues; respond to each |
| 22–30 | If gates pass, publish the verified demo/release and one launch post on a relevant channel | Real walkthrough and release notes; feedback prioritized and triaged |

Channels: Base/Ethereum builder communities, Foundry and FastAPI community discussions, university hackathon groups, LinkedIn engineering audience, DEV.to/Hashnode, one relevant Reddit community (e.g. r/ethdev if permitted), X, and Show HN when independently tryable. Check current rules for each. Product Hunt is lower priority until a hosted experience and support owner exist; an awesome list or newsletter submission should meet the curator's criteria after a license and maintained release are available. No scraped contacts, bulk DMs, star-swaps, paid stars, bots or organized voting.

## Days 31–90

| Period | Objective | Concrete activity |
| --- | --- | --- |
| 31–45 | Earn trust | Review every legitimate report weekly, continue security remediation, maintain reproducible deployment and changelog |
| 46–60 | Expand developer value | Publish two evidence-based tutorials, improve one end-to-end flow from feedback and review small contributor PRs |
| 61–75 | Improve adoption | Add one constrained, high-value roadmap feature (such as activity history or receipt status clarity) with acceptance tests |
| 76–90 | Sustain maintenance | Review issue aging, release checklist, dependency updates and contributor workload; publish a transparent progress update |

## Measure meaningful adoption

Record weekly, using GitHub's Insights traffic view when available and access permits:

| Metric | Definition |
| --- | --- |
| Unique visitors/referrals | GitHub traffic counts and referrer sources; unavailable data stays unknown |
| Stars/forks | Change from weekly snapshot; not active usage |
| Demo attempts | Voluntary feedback or consented minimal analytics; no wallet tracking or sensitive identifiers |
| Setup success | Number of participants who report a successful fresh local start / attempts reported |
| Useful feedback | Distinct reproducible issues or actionable UX comments, not generic reactions |
| Contributors | Unique authors of accepted, substantive contributions; do not count automated update PRs |
| Responsiveness | Median time to first useful maintainer response if enough observations exist |

Working goals, not guarantees: ask 3–5 developers for voluntary setup feedback, publish one verified demo walkthrough, triage new issues weekly and review at least one scoped contributor improvement if submissions arrive. Do not optimize primarily for stars. Review why visitors leave, what users can actually try, and whether support effort is sustainable.

For changes to the project, follow the [contribution guide](../CONTRIBUTING.md), [security policy](../SECURITY.md) and [readiness document](../PRODUCTION_READINESS.md).
