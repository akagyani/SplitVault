# SplitVault local demo walkthrough

This walkthrough describes the simulated frontend, not a deployed service, a wallet integration test, or an onchain payment. The scenarios are based on [the browser regression tests](../SplitVault/frontend/e2e/demo.spec.ts). All balances and addresses are simulated; do not use real funds, credentials or wallet keys.

## 1. Start a clean session

Use Node.js 22 and npm. From the repository root:

```bash
cd SplitVault/frontend
npm ci
npm run dev
```

Use a clean frontend environment without live Privy and contract configuration. Open http://localhost:3000 in a fresh browser profile. Confirm **Local demo** appears in the header and choose **Try the interactive demo**. If live sign-in is offered instead, stop and check the local environment; do not use these simulated instructions against a live wallet.

1. Select **Get $100 Demo Funds** and check the displayed balance.
2. Use **Refresh** to verify the balance.
3. Open **Receipts** and the demo funds receipt. It should identify the local off-chain simulation; blockchain verification is disabled.

The $100 figure is a simulated amount, not a reward or real USDC.

## 2. Group escrow: pay and refund

1. In **Pools**, choose **Create split pool**.
2. Title: `Shared dinner demo`. Select **Use Demo Vendor**, enter target amount `20` and number of splits `4`.
3. Create the pool. Choose **Pay My Share**, then **Pay $5.00**.
4. Observe one of four shares paid and the balance decrease by $5.
5. Choose **Cancel Pool**, then **Claim Refund**. The balance should return to its previous amount.

For a separate settlement example, create a $20 target with one split and pay $20; it should become fully funded, and the cancellation/refund controls should not be available.

## 3. Reversible transfer

1. Open **Reversible send**.
2. Select **Demo Friend**, enter amount `10` and note `Undo demo`.
3. Send $10 and confirm the pending state.
4. While the undo window is open, choose **Undo & Reclaim Funds**. Observe **Undone** and the simulated balance restored.

An expired or finalized live transfer is not reversible through this feature.

## 4. Recurring spending cap

1. Open **Recurring payments**.
2. Enter a subscription name, choose **Use Demo Merchant**, and set max cap per period to `15`.
3. Create the subscription, then choose **Simulate Merchant Charge**.
4. Observe the simulated balance decrease by $15 and the next charge become unavailable for the current period.
5. Choose **Kill Switch (Revoke)** and verify the mandate says **Revoked** with no charge control.

Revocation affects future charges once confirmed in live mode; it does not reverse past charges.

## 5. Check receipts and accessibility

- Verify transaction descriptions clearly distinguish local simulation from blockchain evidence.
- On a narrow viewport, navigate between tabs with arrow keys, open a dialog, press Escape and check focus returns to its opener.
- Sign out. For repeated scenarios, use a fresh browser session rather than assuming the previous state resets.

For automated checks, follow [browser end-to-end tests](../README.md#browser-end-to-end-tests) in the README.

## Screenshot and video capture checklist

See the [local verification record](DEMO_VERIFICATION.md) for reviewed desktop and mobile captures with source and limitations.

After running the current source, record a clean browser tab with the local-demo marker visible. Suggested shots: landing page, funded pool, refund, pending and undone transfer, active and revoked mandate, receipt details, mobile screen. Use fictional names and simulated addresses only. Inspect every image for visible tokens, emails, private keys, URLs with credentials, identifying account data and wallet details. Crop only after confirming no secrets are retained.

Use the [brand asset](BRAND.md) as a promotional illustration; do not present it as an actual application screenshot. Publish the captures only after maintainer review, and link to their exact source SHA. Historical captures should not be reused as proof of current behavior.

For a dedicated, credential-free preview build and optional screenshot capture, see [demo deployment](DEMO_DEPLOYMENT.md). Live testnet evidence belongs in a separate deployment report with chain ID 84532, verified contract addresses, transaction status and reproducible configuration. See [testnet readiness](../PRODUCTION_READINESS.md).
