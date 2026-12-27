# First contributor tasks — draft issue backlog

**Reviewed:** 27 December 2026, main at `67d890da196fb0984d1af2ccd9fb6ed413931ec8`.
These are drafts, not opened issues. Search for duplicates again before posting.
The MIT license is on main; release/security gates still apply. Work only
in the credential-free local simulation. Do not request real wallet keys,
real payment data, or testnet signing credentials.

## 1. docs: add a sanitized simulated receipt screenshot

**Labels:** `documentation`, `good first issue`
**Suggested effort:** 1–2 hours.

The [demo verification record](DEMO_VERIFICATION.md) includes landing, group
pool and undo screenshots, but no detailed receipt capture. A current receipt
image would make simulated status and provenance easier for first-time users
to understand.

**Relevant paths**

- `docs/DEMO_WALKTHROUGH.md`
- `docs/DEMO_VERIFICATION.md`
- `SplitVault/frontend/e2e/demo.spec.ts`

**Acceptance criteria**

- [ ] Reproduce a receipt in explicit simulation-only mode using fictional input.
- [ ] Capture a readable receipt showing the off-chain/simulation marker.
- [ ] Ensure no email, credentials, real wallet/account details or live
  transaction claim appears; record the exact source SHA and capture date.
- [ ] Add the reviewed image and its relative link to the walkthrough or
  verification record. Keep the image reasonably small.
- [ ] Run the existing browser tests and report results in the PR.

From `SplitVault/frontend`, after installing locked dependencies and
Chromium: `npm run test:e2e`. Follow the
[demo deployment guide](DEMO_DEPLOYMENT.md) to use an isolated build.

## 2. fix(ui): verify and prevent mobile toast overlap on payment controls

**Labels:** `bug`, `accessibility`, `good first issue`
**Suggested effort:** 2–4 hours.

The Phase 19 [verification record](DEMO_VERIFICATION.md) describes a narrow
viewport capture obstructed by notifications. The capture workaround dismissed
toasts; it did not establish that the UX problem is fixed. Reproduce the
behavior before changing the layout.

**Relevant paths**

- `SplitVault/frontend/src/components/ui/Toaster.tsx`
- `SplitVault/frontend/e2e/demo.spec.ts`
- `SplitVault/frontend/UX_CHECKLIST.md`

**Acceptance criteria**

- [ ] Reproduce one action sequence with visible notifications at phone width
  (375 px), noting expected and actual behavior.
- [ ] If overlap occurs, make the smallest responsive adjustment necessary so
  the payment/undo controls remain usable; preserve toast dismiss buttons,
  keyboard access and accessible announcements.
- [ ] Add a focused regression test with notifications visible, rather than
  hiding them merely to make the test pass.
- [ ] Verify layout at desktop width too and record screenshots with fictional
  demo inputs only.
- [ ] Run `npm run lint`, `npx tsc --noEmit` and `npm run test:e2e`.

Do not change authentication, merchant signing or contract behavior.

## 3. docs: explain group expense escrow for meals and trips

**Labels:** `documentation`, `good first issue`
**Suggested effort:** 1–2 hours.

SplitVault's group-payment concept is that participants fund their own
shares rather than one person advancing the whole bill. Add a short,
practical explanation to the existing four-share simulated escrow walkthrough.
The current prototype does not book trips, integrate restaurant checkout,
collect debts automatically, or guarantee settlement.

**Relevant paths**

- `README.md`
- `docs/DEMO_WALKTHROUGH.md`
- `SplitVault/frontend/src/components/GroupPoolsTab.tsx`

**Acceptance criteria**

- [ ] Describe a shared meal or trip expense using fictional amounts, where
  each participant contributes a share to the escrow pool.
- [ ] Distinguish fully funded settlement, an incomplete pool, cancellation
  and eligible refunds according to the implemented rules.
- [ ] Explain the difference from paying the whole bill and chasing friends
  for reimbursement; clearly label the current demo as simulated.
- [ ] Verify the instructions against the current interface, link to the
  walkthrough, and avoid claiming booking or live merchant integration.
- [ ] Check relative links and confirm the demo steps work without credentials.

For all three tasks: follow [CONTRIBUTING.md](../CONTRIBUTING.md). Comment
with a short implementation plan before starting; a maintainer can clarify
the scope. Do not post a security vulnerability or sensitive log in a public
issue; use [SECURITY.md](../SECURITY.md).
