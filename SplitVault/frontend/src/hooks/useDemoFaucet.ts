"use client";

import { useNow } from "@/hooks/useNow";
import { useSplitVault } from "@/hooks/useSplitVault";
import { useTxRunner } from "@/hooks/useTxRunner";
import { USDC_UNIT, nowSeconds } from "@/lib/contracts";
import { makeReceipt } from "@/lib/receipts";

export const FAUCET_AMOUNT = 100n * USDC_UNIT;

/**
 * The one "Get $100 Demo Funds" action, shared by the navbar and the judge helper so both show the
 * same spinner, toast, receipt and cooldown. `locked` is true while any write is running anywhere.
 */
export function useDemoFaucet() {
  const { faucetAvailableAt, balanceStatus, claimDemoFaucet } = useSplitVault();
  const { run, pendingKey, locked: txLocked } = useTxRunner();
  const locked = txLocked || balanceStatus !== "ready";
  const now = useNow();

  const cooldown = faucetAvailableAt && now ? Math.max(0, faucetAvailableAt - now) : 0;

  const claim = () =>
    run(claimDemoFaucet, {
      key: "faucet",
      loading: "Adding $100 demo funds",
      success: "$100.00 added to your balance",
      successDetail: "These are test dollars with no real-world value.",
      failure: "Couldn't add demo funds",
      receipt: (result) =>
        makeReceipt({
          kind: "funds",
          event: "faucet",
          title: "Demo funds",
          summary: "You received $100.00 of free demo USDC. It's a test token with no real-world value.",
          amount: FAUCET_AMOUNT,
          direction: "in",
          statusLabel: "Received",
          tone: "success",
          at: now || nowSeconds(),
          atLabel: "Received",
          result,
          details: [{ label: "Token", value: "Demo USDC (test token)" }],
        }),
    });

  return {
    claim,
    /** True while this button's own claim is running (show the spinner). */
    loading: pendingKey === "faucet",
    /** Disable while a write is in flight or the faucet/balance snapshot is unavailable. */
    locked,
    /** True during the faucet's cooldown. */
    cooling: cooldown > 0,
    /** Seconds until the next claim is allowed. */
    cooldown,
  };
}
