"use client";

import { Clock, Droplets, Lock, Zap } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { Overlay } from "@/components/ui/Overlay";
import { useDemoFaucet } from "@/hooks/useDemoFaucet";
import { useNow } from "@/hooks/useNow";
import { useSplitVault } from "@/hooks/useSplitVault";
import { useTxRunner } from "@/hooks/useTxRunner";
import { USDC_UNIT, formatUSDC, nowSeconds } from "@/lib/contracts";
import { labelFor } from "@/lib/directory";
import { formatClock, formatDateTime } from "@/lib/format";
import { makeReceipt } from "@/lib/receipts";
import type { PoolView } from "@/lib/types";

export interface PayShareTarget {
  pool: PoolView;
  /** What this payment will be (the user's share, or whatever is left of it). */
  amount: bigint;
}

export function PayShareModal({ target, onClose }: { target: PayShareTarget | null; onClose: () => void }) {
  return (
    <Overlay
      open={target !== null}
      onClose={onClose}
      title="Pay your share"
      description={target ? `Your payment to ${target.pool.title}.` : undefined}
      size="sm"
    >
      {target ? <PayShareBody target={target} onDone={onClose} /> : null}
    </Overlay>
  );
}

function PayShareBody({ target, onDone }: { target: PayShareTarget; onDone: () => void }) {
  const { pool, amount } = target;
  const { usdcBalance, balanceStatus, balanceRefreshing, refreshBalance, contributeToPool, userAddress } = useSplitVault();
  const { run, pendingKey, locked } = useTxRunner();
  const faucet = useDemoFaucet();
  const now = useNow();

  const enough = usdcBalance >= amount;
  const completes = pool.totalDeposited + amount >= pool.targetAmount;
  const vendor = labelFor(pool.vendor, userAddress);

  const pay = () =>
    run(() => contributeToPool(pool.id, amount), {
      key: "pay",
      loading: "Paying your share",
      success: completes ? `${pool.title} is fully funded` : `You paid ${formatUSDC(amount)}`,
      successDetail: completes
        ? `${vendor} is being paid automatically from escrow.`
        : "Your money is held in escrow until the pool is full.",
      failure: "Couldn't pay your share",
      receipt: (result) =>
        makeReceipt({
          kind: "pool",
          refId: pool.id,
          event: completes ? "funded" : "contributed",
          title: pool.title,
          summary: completes
            ? `You paid ${formatUSDC(amount)} and completed the pool, so ${vendor} was paid ${formatUSDC(pool.targetAmount)} automatically.`
            : `You paid ${formatUSDC(amount)} into the pool. It stays in escrow until ${formatUSDC(pool.targetAmount)} is collected, or you can claim it back after the deadline.`,
          amount,
          direction: "out",
          statusLabel: completes ? "Pool paid out" : "Held in escrow",
          tone: completes ? "success" : "pending",
          at: now || nowSeconds(),
          atLabel: "Paid",
          result,
          details: [
            { label: "Pool", value: `Group pool #${pool.id}` },
            { label: "Pays", value: vendor },
            { label: "Pool deadline", value: formatDateTime(pool.deadline) },
          ],
        }),
      onSuccess: onDone,
    });

  return (
    <div>
      <p className="mt-2 text-center font-display text-5xl leading-none font-semibold tabular-nums">
        {formatUSDC(amount)}
        <span className="ml-1.5 text-base font-medium text-ink-mute">USDC</span>
      </p>

      <ul className="mt-6 flex flex-col gap-3.5 text-[15px] leading-snug text-ink-soft">
        <Rule icon={<Lock aria-hidden className="size-4" />}>Held in escrow, not sent to anyone yet.</Rule>
        <Rule icon={<Zap aria-hidden className="size-4" />}>
          {vendor} is paid automatically when the pool reaches {formatUSDC(pool.targetAmount)}.
        </Rule>
        <Rule icon={<Clock aria-hidden className="size-4" />}>
          Not full by {formatDateTime(pool.deadline)}? Claim a full refund.
        </Rule>
      </ul>

      <div className="mt-6 flex items-center justify-between rounded-control bg-canvas px-4 py-3 text-[15px]">
        <span className="text-ink-soft">Your balance</span>
        <span role="status" className="text-right font-semibold tabular-nums">
          {balanceStatus === "ready"
            ? formatUSDC(usdcBalance)
            : balanceStatus === "stale"
              ? `Last known: ${formatUSDC(usdcBalance)}`
              : balanceStatus === "loading" ? "Loading…" : "Unavailable"}
        </span>
      </div>

      {balanceStatus !== "ready" ? (
        <div className="mt-4 rounded-control bg-canvas p-4">
          <p role="status" className="text-sm text-ink-soft">Refresh your balance before paying.</p>
          <Button
            variant="outline"
            fullWidth
            className="mt-3"
            loading={balanceRefreshing}
            onClick={() => void refreshBalance().catch(() => undefined)}
          >
            Refresh balance
          </Button>
        </div>
      ) : enough ? (
        <Button size="lg" fullWidth className="mt-4" loading={pendingKey === "pay"} disabled={locked && pendingKey !== "pay"} onClick={pay}>
          Pay {formatUSDC(amount)}
        </Button>
      ) : (
        <div className="mt-4 rounded-control bg-marigold-tint p-4 text-marigold-ink">
          <p className="text-[15px] leading-snug font-medium">
            You need {formatUSDC(amount - usdcBalance)} more. Demo funds are free.
          </p>
          <Button
            variant="dark"
            fullWidth
            className="mt-3"
            loading={faucet.loading}
            disabled={(faucet.locked && !faucet.loading) || faucet.cooling}
            onClick={faucet.claim}
            icon={<Droplets aria-hidden className="size-4" />}
            data-autofocus=""
          >
            {faucet.cooling ? `Next claim in ${formatClock(faucet.cooldown)}` : `Get ${formatUSDC(100n * USDC_UNIT)} Demo Funds`}
          </Button>
        </div>
      )}
    </div>
  );
}

function Rule({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-patina-tint text-patina-strong">{icon}</span>
      <span className="pt-0.5">{children}</span>
    </li>
  );
}
