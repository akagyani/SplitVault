"use client";

import { HandCoins, Receipt as ReceiptIcon, Repeat, Undo2, Users } from "lucide-react";
import type { ReactNode } from "react";

import { DirectionIcon } from "@/components/ReceiptModal";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Overlay } from "@/components/ui/Overlay";
import { useNow } from "@/hooks/useNow";
import { useReceipts } from "@/hooks/useReceipts";
import { formatUSDC } from "@/lib/contracts";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { ReceiptKind } from "@/lib/receipts";

const KIND_ICON: Record<ReceiptKind, ReactNode> = {
  pool: <Users aria-hidden className="size-5" />,
  transfer: <Undo2 aria-hidden className="size-5" />,
  subscription: <Repeat aria-hidden className="size-5" />,
  funds: <HandCoins aria-hidden className="size-5" />,
};

const KIND_TILE: Record<ReceiptKind, string> = {
  pool: "bg-patina-tint text-patina-strong",
  transfer: "bg-marigold-tint text-marigold-ink",
  subscription: "bg-signal-tint text-signal-strong",
  funds: "bg-sunken text-ink-soft",
};

/** Everything the user has paid, sent or subscribed to on this device, newest first. */
export function ReceiptsDrawer() {
  const { receipts, drawerOpen, setDrawerOpen, open } = useReceipts();
  const now = useNow();

  return (
    <Overlay
      open={drawerOpen}
      onClose={() => setDrawerOpen(false)}
      variant="drawer"
      title="Receipts"
      description="Receipts saved in this browser. Demo receipts reset on reload; blockchain links appear when available."
    >
      {receipts.length === 0 ? (
        <EmptyState icon={<ReceiptIcon aria-hidden className="size-6" />} title="No receipts yet" className="mt-2">
          Pay into a pool, send money or start a subscription and its receipt shows up here.
        </EmptyState>
      ) : (
        <ul className="-mx-2 mt-1 divide-y divide-line">
          {receipts.map((receipt) => (
            <li key={receipt.id}>
              <button
                type="button"
                onClick={() => open(receipt)}
                className="flex w-full items-center gap-3.5 rounded-control px-2 py-3.5 text-left hover:bg-canvas"
              >
                <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl", KIND_TILE[receipt.kind])}>
                  {KIND_ICON[receipt.kind]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold">{receipt.title}</span>
                  <span className="mt-0.5 block truncate text-sm text-ink-mute">
                    {receipt.statusLabel} {now ? formatRelative(receipt.at, now) : ""}
                  </span>
                </span>
                {receipt.amount !== null ? (
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span
                      className={cn(
                        "flex items-center gap-0.5 text-[15px] font-semibold tabular-nums",
                        receipt.direction === "in" && "text-patina-strong",
                      )}
                    >
                      <DirectionIcon direction={receipt.direction} className="size-3.5" />
                      {formatUSDC(receipt.amount)}
                    </span>
                    {receipt.simulated ? <Badge tone="neutral">Demo</Badge> : null}
                  </span>
                ) : receipt.simulated ? (
                  <Badge tone="neutral">Demo</Badge>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Overlay>
  );
}
