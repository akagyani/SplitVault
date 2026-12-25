# Frontend usability and accessibility checks

Run on local Demo Mode first, then on the configured Base Sepolia testnet only.
Never use real funds. These are manual acceptance checks, not an accessibility certification.

## Entry and layout

- At 320, 375, 768, 1024 and 1440 CSS pixels, check that the header,
  landing preview, dashboard navigation, pool cards and payment forms do not
  clip or cause page-wide horizontal scrolling.
- In Demo Mode, the header identifies a local simulation. The demo button
  starts without asking for email; the illustrative receipt/pool preview is static.
- In configured live mode, the landing button signs in with email or Google.
  The page explains the Base Sepolia testnet and possible network fees.
- The dashboard bottom bar remains reachable and does not cover the last
  content on phones/tablets, including devices with a bottom safe area.
- The quick-start guide can be expanded/collapsed as before.

## Keyboard and focus

- Tab to the skip link and activate it; focus moves to main content.
- Use Left/Right and Home/End within dashboard tabs. The selected panel
  updates and aria-controls resolves to the corresponding panel.
- Open a payment modal or receipt drawer. The underlying dashboard must
  not accept focus or pointer interactions while the dialog is open.
- Tab and Shift+Tab wrap within the active overlay. Disabled and invisible
  controls are skipped. Escape closes only the active overlay.
- Open a receipt from the drawer, close it, and verify that normal page
  interaction and scrolling are restored. Repeat several times.
- A payment modal opens without initially focusing the Pay button; pressing
  Enter on opening should not submit the charge.
- Close dialogs via the close button, Escape and the backdrop. Focus returns
  to the opener if it remains connected and enabled, or to the main content.
- Trigger a visible error and a successful transaction with View receipt.
  Notifications remain until dismissed unless explicitly timed or replaced.

## Functional regression

- Sign in, claim demo funds, create and contribute to a pool, and view its receipt.
- Create and cancel a reversible transfer; test finalization after the undo window.
- Create a recurring mandate, simulate a permitted charge, then revoke it.
- Demo receipts must say Local demo (off-chain) and not imply blockchain proof.
- For testnet receipts, distinguish an exact transaction link from a contract link.
- Sign out and confirm account-specific controls and receipts reset as expected.
- Repeat with reduced-motion enabled. Confirm the UI remains usable.

## Dashboard data recovery

- Sign in with a fresh account; while the balance is loading, do not show a verified zero.
  Once the check succeeds, a genuine zero is valid.
- In configured testnet mode, simulate an unsuccessful RPC request before the
  first successful balance/list load. Expect an unavailable balance and a retryable
  list error, not a zero balance or "No transfers yet".
- After a successful load, fail a subsequent RPC request. Retain the last known
  balance and list results, explicitly marked as stale. Do not allow balance-dependent
  send/pay actions or faucet claims until the balance/cooldown read succeeds again.
- Restore connectivity and refresh; errors clear after successful reads.
- Throttle requests and complete a successful write during an earlier balance request.
  Only the latest request may update the balance.
- Sign out during a request, then sign back in. Old responses must not overwrite current data.
- Verify normal demo and testnet transactions and genuine empty lists still work.
  Browser offline mode alone does not simulate RPC errors in the local-only demo engine.

## Automated checks

From the frontend directory: `npm run lint`, `npx tsc --noEmit`, and
`npm run test:e2e` (after `npx playwright install chromium`). The latter builds
the demo production bundle and exercises key payment flows in Chromium.
Manual checks are still needed for live Privy/testnet behavior, other browsers,
network failure simulation and accessibility review.
The existing dependency advisory remains a release blocker even if builds pass.
