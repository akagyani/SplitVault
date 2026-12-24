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

## Automated checks

From the frontend directory: npm run lint, npx tsc --noEmit, npm run build.
The existing dependency advisory remains a release blocker even if builds pass.
