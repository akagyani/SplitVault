"use client";

import { ArrowDownLeft, ArrowUpRight, BadgeCheck, CircleSlash, Hourglass, ShieldCheck } from "lucide-react";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Overlay } from "@/components/ui/Overlay";
import { useReceipts } from "@/hooks/useReceipts";
import { formatUSDC } from "@/lib/contracts";
import { KIND_LABEL, receiptDate, verifyLink, type Receipt, type ReceiptTone } from "@/lib/receipts";
import { cn } from "@/lib/cn";

const TONE_BADGE: Record<ReceiptTone, BadgeTone> = {
  success: "success",
  pending: "pending",
  neutral: "neutral",
  danger: "danger",
};

/** The digital receipt for any pool, transfer, subscription charge or top-up. Mounted once at the page root. */
export function ReceiptModal() {
  const { active, close } = useReceipts();

  return (
    <Overlay open={active !== null} onClose={close} title="Receipt" size="sm" footer={active ? <VerifyFooter receipt={active} /> : null}>
      {active ? <ReceiptBody receipt={active} /> : null}
    </Overlay>
  );
}

function ReceiptBody({ receipt }: { receipt: Receipt }) {
  const Icon = receipt.tone === "success" ? BadgeCheck : receipt.tone === "pending" ? Hourglass : receipt.tone === "danger" ? CircleSlash : ShieldCheck;
  const sign = receipt.direction === "out" ? "−" : receipt.direction === "in" ? "+" : "";

  const rows: Array<{ label: string; value: string }> = [
    { label: receipt.atLabel, value: receiptDate(receipt) },
    ...receipt.details,
    { label: "Network", value: receipt.simulated ? "Local demo (off-chain)" : "Base Sepolia (test network)" },
  ];

  return (
    <div>
      <div className="flex flex-col items-center text-center">
        <span
          className={cn(
            "grid size-14 place-items-center rounded-full",
            receipt.tone === "success" && "bg-patina-tint text-patina-strong",
            receipt.tone === "pending" && "bg-marigold-tint text-marigold-ink",
            receipt.tone === "danger" && "bg-signal-tint text-signal-strong",
            receipt.tone === "neutral" && "bg-sunken text-ink-soft",
          )}
        >
          <Icon aria-hidden className="size-7" />
        </span>

        {receipt.amount !== null ? (
          <p
            className={cn(
              "mt-4 font-display text-[2.75rem] leading-none font-semibold tabular-nums",
              receipt.direction === "in" && "text-patina-strong",
            )}
            aria-label={`${receipt.direction === "out" ? "Paid" : receipt.direction === "in" ? "Received" : "Amount"} ${formatUSDC(receipt.amount)} USDC`}
          >
            {sign}
            {formatUSDC(receipt.amount)}
            <span className="ml-1.5 text-base font-medium text-ink-mute">USDC</span>
          </p>
        ) : null}

        <h3 className={cn("text-lg font-semibold", receipt.amount !== null ? "mt-3" : "mt-4")}>{receipt.title}</h3>
        <div className="mt-2 flex items-center gap-2">
          <Badge tone={TONE_BADGE[receipt.tone]}>{receipt.statusLabel}</Badge>
          <span className="text-sm text-ink-mute">{KIND_LABEL[receipt.kind]}</span>
        </div>
        <p className="mt-4 max-w-sm text-[15px] leading-relaxed text-ink-soft">{receipt.summary}</p>
      </div>

      <dl className="mt-6 border-t border-dashed border-line-strong pt-4">
        {rows.map((row) => (
          <div key={`${row.label}-${row.value}`} className="flex items-baseline justify-between gap-6 py-2 text-[15px]">
            <dt className="shrink-0 text-ink-mute">{row.label}</dt>
            <dd className="min-w-0 text-right font-medium break-words">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function VerifyFooter({ receipt }: { receipt: Receipt }) {
  const link = verifyLink(receipt);
  const base =
    "inline-flex h-12 w-full items-center justify-center gap-2 rounded-control px-5 text-base font-semibold transition-colors";

  if (!link.url) {
    return (
      <div>
        <button type="button" disabled aria-disabled className={cn(base, "cursor-not-allowed bg-sunken text-ink-mute")}>
          Verify on BaseScan ↗
        </button>
        <p className="mt-2 text-center text-sm text-ink-mute">
          {receipt.simulated
            ? "This is a simulated payment. No blockchain transaction was created."
            : "No blockchain verification link is available for this receipt."}
        </p>
      </div>
    );
  }

  return (
    <div>
      <a href={link.url} target="_blank" rel="noopener noreferrer" className={cn(base, "bg-ink text-white hover:bg-ink-hover")}>
        {link.exact ? "View transaction on BaseScan" : "View contract on BaseScan"} ↗<span className="sr-only"> (opens in a new tab)</span>
      </a>
      <p className="mt-2 text-center text-sm text-ink-mute">
        {link.exact
          ? (receipt.hashNote ?? "Opens this exact transaction on BaseScan.")
          : "Opens the contract on BaseScan, where every payment of this kind is listed."}
      </p>
    </div>
  );
}

/** Direction arrow shared by receipt rows. */
export function DirectionIcon({ direction, className }: { direction: Receipt["direction"]; className?: string }) {
  if (direction === "out") return <ArrowUpRight aria-hidden className={className} />;
  if (direction === "in") return <ArrowDownLeft aria-hidden className={className} />;
  return <ShieldCheck aria-hidden className={className} />;
}
