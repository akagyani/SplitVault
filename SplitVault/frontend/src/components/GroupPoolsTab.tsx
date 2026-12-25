"use client";

import { Ban, CircleCheck, Clock, HandCoins, Plus, Undo2, Users } from "lucide-react";
import { useMemo, useState } from "react";

import { CreatePoolModal } from "@/components/pools/CreatePoolModal";
import { PayShareModal, type PayShareTarget } from "@/components/pools/PayShareModal";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState, InlineError, Skeleton } from "@/components/ui/EmptyState";
import { SplitBar } from "@/components/ui/SplitBar";
import { ListHeading, TabHeader } from "@/components/ui/TabHeader";
import { useAutoList } from "@/hooks/useAutoList";
import { useNow } from "@/hooks/useNow";
import { useReceipts } from "@/hooks/useReceipts";
import { useSplitVault } from "@/hooks/useSplitVault";
import { useTxRunner } from "@/hooks/useTxRunner";
import { cn } from "@/lib/cn";
import { formatUSDC, nowSeconds } from "@/lib/contracts";
import { labelFor } from "@/lib/directory";
import { formatCountdown } from "@/lib/format";
import { makeReceipt, poolReceipt } from "@/lib/receipts";
import type { PoolStatus, PoolView } from "@/lib/types";

/* -------------------------------------------------------------------------- */
/*                         Live view of a pool at "now"                       */
/* -------------------------------------------------------------------------- */

/** The list is fetched every few seconds but the clock ticks every second, so flags are recomputed here. */
function atNow(pool: PoolView, now: number) {
  const status: PoolStatus =
    pool.status === "open" && now > 0 && now > pool.deadline ? "expired" : pool.status;
  const secondsLeft = Math.max(0, pool.deadline - now);

  const share = (pool.targetAmount + BigInt(pool.expectedParticipants) - 1n) / BigInt(Math.max(1, pool.expectedParticipants));
  const remaining = pool.targetAmount > pool.totalDeposited ? pool.targetAmount - pool.totalDeposited : 0n;
  const owed = share > pool.myContribution ? share - pool.myContribution : 0n;
  const payNow = owed < remaining ? owed : remaining;

  return {
    status,
    secondsLeft,
    share,
    payNow,
    sharePaid: pool.myContribution >= share,
    canPay: status === "open" && payNow > 0n,
    canRefund: (status === "cancelled" || status === "expired") && pool.myContribution > 0n,
    canCancel: pool.isCreator && status === "open",
    paidShares: pool.targetAmount > 0n ? (Number((pool.totalDeposited * 10_000n) / pool.targetAmount) / 10_000) * pool.expectedParticipants : 0,
  };
}

const STATUS_BADGE: Record<PoolStatus, { tone: BadgeTone; label: string }> = {
  open: { tone: "success", label: "Open" },
  funded: { tone: "solid", label: "Fully funded" },
  cancelled: { tone: "neutral", label: "Cancelled" },
  expired: { tone: "pending", label: "Expired" },
};

/* -------------------------------------------------------------------------- */
/*                                    Tab                                     */
/* -------------------------------------------------------------------------- */

export function GroupPoolsTab() {
  const { fetchPools } = useSplitVault();
  const pools = useAutoList(fetchPools);
  const now = useNow();
  const [creating, setCreating] = useState(false);
  const [paying, setPaying] = useState<PayShareTarget | null>(null);

  const { open, finished } = useMemo(() => {
    const all = pools.items ?? [];
    const isOpen = (pool: PoolView) => pool.status === "open" && (now === 0 || now <= pool.deadline);
    return {
      open: all.filter(isOpen).sort((a, b) => a.deadline - b.deadline),
      finished: all.filter((pool) => !isOpen(pool)),
    };
  }, [pools.items, now]);

  return (
    <section aria-label="Group pools">
      <TabHeader
        title="Group pools"
        description="Split a bill without chasing anyone. Everyone pays their share, or everyone gets their money back."
        action={
          <Button size="lg" onClick={() => setCreating(true)} icon={<Plus aria-hidden className="size-5" />}>
            Create split pool
          </Button>
        }
      />

      {pools.error ? <InlineError message={pools.items !== null ? `Showing last loaded pools. ${pools.error}` : pools.error} onRetry={pools.reload} /> : null}

      {pools.loading ? (
        <div className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label="Loading pools">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      ) : pools.items === null || (pools.error && pools.items.length === 0) ? null : pools.items.length === 0 ? (
        <EmptyState
          icon={<Users aria-hidden className="size-6" />}
          title="No pools yet"
          action={
            <Button onClick={() => setCreating(true)} icon={<Plus aria-hidden className="size-4" />}>
              Create split pool
            </Button>
          }
        >
          Start a pool for a trip, a dinner or club dues. Friends pay their share here and the vendor is paid when it&apos;s full.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-10">
          {open.length > 0 ? (
            <div>
              <ListHeading count={open.length}>Open now</ListHeading>
              <div className="grid gap-4 lg:grid-cols-2">
                {open.map((pool) => (
                  <PoolCard key={pool.id.toString()} pool={pool} now={now} onPay={setPaying} />
                ))}
              </div>
            </div>
          ) : null}
          {finished.length > 0 ? (
            <div>
              <ListHeading count={finished.length}>Finished</ListHeading>
              <div className="grid gap-4 lg:grid-cols-2">
                {finished.map((pool) => (
                  <PoolCard key={pool.id.toString()} pool={pool} now={now} onPay={setPaying} />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      <CreatePoolModal open={creating} onClose={() => setCreating(false)} />
      <PayShareModal target={paying} onClose={() => setPaying(null)} />
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                    Card                                    */
/* -------------------------------------------------------------------------- */

function PoolCard({ pool, now, onPay }: { pool: PoolView; now: number; onPay: (target: PayShareTarget) => void }) {
  const { userAddress, mode, cancelPool, claimPoolRefund } = useSplitVault();
  const { run, pendingKey, locked } = useTxRunner();
  const { find, open } = useReceipts();

  const live = atNow(pool, now);
  const badge = STATUS_BADGE[live.status];
  const vendor = labelFor(pool.vendor, userAddress);
  const creator = labelFor(pool.creator, userAddress);
  const closed = live.status !== "open";
  const urgent = live.status === "open" && live.secondsLeft > 0 && live.secondsLeft < 3600;
  const at = now || nowSeconds();

  const [whole, cents = "00"] = formatUSDC(pool.totalDeposited).replace("$", "").split(".");

  const showReceipt = () => {
    const stored = find("pool", pool.id.toString(), ["funded", "contributed"]);
    open(poolReceipt({ ...pool, status: live.status }, { me: userAddress, simulated: mode === "demo", stored }));
  };

  const cancel = () =>
    run(() => cancelPool(pool.id), {
      key: `cancel-${pool.id}`,
      loading: `Cancelling ${pool.title}`,
      success: `${pool.title} was cancelled`,
      successDetail: "Everyone who paid in can now claim a full refund.",
      failure: "Couldn't cancel the pool",
      receipt: (result) =>
        makeReceipt({
          kind: "pool",
          refId: pool.id,
          event: "cancelled",
          title: pool.title,
          summary: `You cancelled this pool. Everyone who paid in, including you, can claim a full refund.`,
          amount: pool.totalDeposited,
          statusLabel: "Cancelled",
          tone: "neutral",
          at,
          atLabel: "Cancelled",
          result,
          details: [{ label: "Pool", value: `Group pool #${pool.id}` }],
        }),
    });

  const refund = () =>
    run(() => claimPoolRefund(pool.id), {
      key: `refund-${pool.id}`,
      loading: "Claiming your refund",
      success: `${formatUSDC(pool.myContribution)} refunded`,
      successDetail: "It's back in your balance.",
      failure: "Couldn't claim the refund",
      receipt: (result) =>
        makeReceipt({
          kind: "pool",
          refId: pool.id,
          event: "refunded",
          title: pool.title,
          summary: `You claimed back your ${formatUSDC(pool.myContribution)} from a pool that ${live.status === "cancelled" ? "was cancelled" : "didn't reach its goal"}.`,
          amount: pool.myContribution,
          direction: "in",
          statusLabel: "Refunded",
          tone: "success",
          at,
          atLabel: "Refunded",
          result,
          details: [{ label: "Pool", value: `Group pool #${pool.id}` }],
        }),
    });

  const completed = live.status === "funded" || live.status === "cancelled" || live.status === "expired";

  return (
    <article
      className={cn(
        "relative flex flex-col rounded-card border bg-surface p-5 sm:p-6",
        closed ? "border-line" : "border-line-strong",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xl leading-snug font-semibold">
            {completed ? (
              <button
                type="button"
                onClick={showReceipt}
                className="text-left after:absolute after:inset-0 after:rounded-card after:content-[''] hover:underline hover:underline-offset-4 focus-visible:after:outline-2 focus-visible:after:outline-patina"
              >
                {pool.title}
                <span className="sr-only">. View receipt</span>
              </button>
            ) : (
              pool.title
            )}
          </h3>
          <p className="mt-1 text-sm text-ink-mute">
            Pays {vendor}. Started by {creator}.
          </p>
        </div>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>

      <p className="mt-6 flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <span className="font-display text-[2.25rem] leading-none font-semibold">
          ${whole}
          <span className="text-xl text-ink-mute">.{cents}</span>
        </span>
        <span className="text-[15px] font-medium text-ink-mute">/ {formatUSDC(pool.targetAmount)} USDC</span>
      </p>

      <SplitBar
        shares={pool.expectedParticipants}
        paidShares={live.status === "funded" ? pool.expectedParticipants : live.paidShares}
        tone={live.status === "cancelled" || live.status === "expired" ? "muted" : "patina"}
        label={`${pool.participantCount} of ${pool.expectedParticipants} paid, ${Math.round(pool.progressPct)} percent funded`}
        className="mt-4"
      />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <span className="font-semibold text-ink">
          {pool.participantCount} of {pool.expectedParticipants} paid
        </span>
        <span className={cn("inline-flex items-center gap-1.5 font-medium tabular-nums", urgent ? "text-marigold-ink" : "text-ink-soft")}>
          {live.status === "funded" ? <CircleCheck aria-hidden className="size-4" /> : <Clock aria-hidden className="size-4" />}
          {live.status === "open"
            ? `${formatCountdown(live.secondsLeft)} left`
            : live.status === "funded"
              ? "Paid out"
              : live.status === "cancelled"
                ? "Cancelled by creator"
                : "Deadline passed"}
        </span>
      </div>

      {live.status === "open" ? (
        <p className="mt-3 text-sm text-ink-soft">
          {live.sharePaid
            ? `Your share of ${formatUSDC(live.share)} is paid.`
            : `Your share is ${formatUSDC(live.payNow)}${pool.myContribution > 0n ? ` (you've paid ${formatUSDC(pool.myContribution)} so far)` : ""}.`}
        </p>
      ) : live.canRefund ? (
        <p className="mt-3 text-sm text-ink-soft">
          {formatUSDC(pool.myContribution)} of yours is waiting to be refunded.
        </p>
      ) : null}

      {completed ? (
        <p aria-hidden className="pointer-events-none mt-4 text-sm font-semibold text-patina-strong">
          View receipt
        </p>
      ) : null}

      {live.canPay || live.canCancel || live.canRefund ? (
        <div className="relative z-10 mt-5 flex flex-wrap gap-2.5">
          {live.canPay ? (
            <Button
              onClick={() => onPay({ pool, amount: live.payNow })}
              disabled={locked}
              icon={<HandCoins aria-hidden className="size-4" />}
              className="flex-1 sm:flex-none"
            >
              Pay My Share
            </Button>
          ) : null}
          {live.canRefund ? (
            <Button
              variant="dark"
              onClick={refund}
              loading={pendingKey === `refund-${pool.id}`}
              disabled={locked && pendingKey !== `refund-${pool.id}`}
              icon={<Undo2 aria-hidden className="size-4" />}
              className="flex-1 sm:flex-none"
            >
              Claim Refund
            </Button>
          ) : null}
          {live.canCancel ? (
            <Button
              variant="outline"
              onClick={cancel}
              loading={pendingKey === `cancel-${pool.id}`}
              disabled={locked && pendingKey !== `cancel-${pool.id}`}
              icon={<Ban aria-hidden className="size-4" />}
              className="flex-1 border-signal/40 text-signal-strong hover:bg-signal-tint sm:flex-none"
            >
              Cancel Pool
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
