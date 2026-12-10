import type { Address, Hex } from "viem";

import { CONTRACTS, addressUrl, formatUSDC, tokenUrl, txUrl } from "./contracts";
import { labelFor } from "./directory";
import { formatDateTime, formatEvery, formatSpan } from "./format";
import type { MandateView, PoolView, TransferView, TxResult } from "./types";

/**
 * Human-readable receipts. A receipt is created when an action succeeds (so it carries the exact
 * transaction hash) or derived on demand from a completed pool, transfer or subscription.
 */

export type ReceiptKind = "pool" | "transfer" | "subscription" | "funds";
export type ReceiptTone = "success" | "pending" | "neutral" | "danger";

export interface ReceiptLine {
  label: string;
  value: string;
}

export interface Receipt {
  id: string;
  kind: ReceiptKind;
  /** Pool / transfer / subscription id (as text); `null` for the faucet. */
  refId: string | null;
  /** What happened, as one of a few stable words, so lists can find the right receipt. */
  event: string;
  title: string;
  /** One plain-English sentence. */
  summary: string;
  amount: bigint | null;
  direction: "out" | "in" | "none";
  statusLabel: string;
  tone: ReceiptTone;
  /** Unix seconds. */
  at: number;
  atLabel: string;
  hash: Hex | null;
  /** Which transaction `hash` is, when it isn't obvious. */
  hashNote: string | null;
  simulated: boolean;
  details: ReceiptLine[];
}

export const KIND_LABEL: Record<ReceiptKind, string> = {
  pool: "Group pool",
  transfer: "Mistake-proof send",
  subscription: "Subscription",
  funds: "Demo funds",
};

/* -------------------------------------------------------------------------- */
/*                                  Verifying                                 */
/* -------------------------------------------------------------------------- */

export interface VerifyLink {
  /** BaseScan link, or `null` when there is nothing on a chain to open (Demo Mode). */
  url: string | null;
  /** True when the link opens this exact transaction rather than the contract page. */
  exact: boolean;
}

export function verifyLink(receipt: Pick<Receipt, "kind" | "hash" | "simulated">): VerifyLink {
  if (receipt.simulated) return { url: null, exact: false };
  if (receipt.hash) return { url: txUrl(receipt.hash), exact: true };
  if (!CONTRACTS) return { url: null, exact: false };

  const url =
    receipt.kind === "funds"
      ? tokenUrl(CONTRACTS.usdc)
      : addressUrl(
          receipt.kind === "pool"
            ? CONTRACTS.groupPool
            : receipt.kind === "transfer"
              ? CONTRACTS.reversibleTransfer
              : CONTRACTS.recurringAllowance,
        );
  return { url, exact: false };
}

/* -------------------------------------------------------------------------- */
/*                         Receipts for completed actions                     */
/* -------------------------------------------------------------------------- */

export interface ReceiptInput {
  kind: ReceiptKind;
  refId?: string | bigint | null;
  event: string;
  title: string;
  summary: string;
  amount?: bigint | null;
  direction?: Receipt["direction"];
  statusLabel: string;
  tone: ReceiptTone;
  at: number;
  atLabel?: string;
  result: Pick<TxResult, "hash" | "simulated">;
  details?: ReceiptLine[];
}

export function makeReceipt(input: ReceiptInput): Receipt {
  const refId = input.refId === undefined || input.refId === null ? null : input.refId.toString();
  return {
    id: `${input.kind}-${input.event}-${refId ?? "x"}-${input.at}-${Math.random().toString(36).slice(2, 7)}`,
    kind: input.kind,
    refId,
    event: input.event,
    title: input.title,
    summary: input.summary,
    amount: input.amount ?? null,
    direction: input.direction ?? "none",
    statusLabel: input.statusLabel,
    tone: input.tone,
    at: input.at,
    atLabel: input.atLabel ?? "Date",
    hash: input.result.hash,
    hashNote: null,
    simulated: input.result.simulated,
    details: input.details ?? [],
  };
}

/* -------------------------------------------------------------------------- */
/*                       Receipts derived from list items                     */
/* -------------------------------------------------------------------------- */

export interface DeriveContext {
  me: Address | null;
  simulated: boolean;
  /** A receipt saved when the user took the matching action, if any: it carries the exact transaction. */
  stored: Receipt | null;
}

function withProof(receipt: Receipt, ctx: DeriveContext, note: string): Receipt {
  if (!ctx.stored?.hash) return receipt;
  return { ...receipt, hash: ctx.stored.hash, hashNote: note };
}

export function poolReceipt(pool: PoolView, ctx: DeriveContext): Receipt {
  const who = (address: string) => labelFor(address, ctx.me);
  const goal = formatUSDC(pool.targetAmount);
  const raised = formatUSDC(pool.totalDeposited);

  const base = {
    id: `pool-view-${pool.id}`,
    kind: "pool" as const,
    refId: pool.id.toString(),
    event: pool.status,
    title: pool.title,
    amount: pool.totalDeposited,
    direction: "none" as const,
    at: ctx.stored?.at ?? pool.deadline,
    atLabel: ctx.stored ? "Your payment" : "Funding deadline",
    hash: null,
    hashNote: null,
    simulated: ctx.simulated,
    details: [
      { label: "Pool", value: `Group pool #${pool.id}` },
      { label: "Pays", value: who(pool.vendor) },
      { label: "Created by", value: who(pool.creator) },
      { label: "Collected", value: `${raised} of ${goal}` },
      { label: "People paid", value: `${pool.participantCount} of ${pool.expectedParticipants}` },
      ...(pool.myContribution > 0n ? [{ label: "Your payment", value: formatUSDC(pool.myContribution) }] : []),
    ],
  };

  const proof = "Opens the transaction where you paid into this pool.";
  if (pool.status === "funded") {
    return withProof(
      {
        ...base,
        summary: `The group reached its ${goal} goal, so ${who(pool.vendor)} was paid automatically from escrow.`,
        statusLabel: "Paid out",
        tone: "success",
      },
      ctx,
      proof,
    );
  }
  if (pool.status === "cancelled") {
    return withProof(
      {
        ...base,
        summary: `${pool.isCreator ? "You" : who(pool.creator)} cancelled this pool. Everyone who paid in can claim a full refund.`,
        statusLabel: "Cancelled",
        tone: "neutral",
      },
      ctx,
      proof,
    );
  }
  return withProof(
    {
      ...base,
      summary: `The pool didn't reach ${goal} by its deadline, so nothing was paid out. Everyone who paid in can claim a full refund.`,
      statusLabel: "Expired",
      tone: "neutral",
    },
    ctx,
    proof,
  );
}

export function transferReceipt(transfer: TransferView, ctx: DeriveContext): Receipt {
  const sent = transfer.role === "sender";
  const other = labelFor(sent ? transfer.recipient : transfer.sender, ctx.me);
  const amount = formatUSDC(transfer.amount);
  const proof = "Opens the transaction that completed this payment.";

  const base = {
    id: `transfer-view-${transfer.id}`,
    kind: "transfer" as const,
    refId: transfer.id.toString(),
    event: transfer.status,
    title: sent ? `Payment to ${other}` : `Payment from ${other}`,
    amount: transfer.amount,
    direction: sent ? ("out" as const) : ("in" as const),
    at: ctx.stored?.at ?? transfer.createdAt,
    atLabel: ctx.stored ? ctx.stored.atLabel : "Sent",
    hash: null,
    hashNote: null,
    simulated: ctx.simulated,
    details: [
      { label: sent ? "To" : "From", value: other },
      ...(transfer.note ? [{ label: "Note", value: transfer.note }] : []),
      { label: "Undo window", value: formatSpan(transfer.unlockTime - transfer.createdAt) },
      { label: "Reference", value: `Transfer #${transfer.id}` },
    ],
  };

  if (transfer.status === "finalized") {
    return withProof(
      {
        ...base,
        summary: sent
          ? `You sent ${amount} to ${other}. The undo window closed and the money was released.`
          : `${other} sent you ${amount}. The undo window closed and the money was released to you.`,
        statusLabel: "Completed",
        tone: "success",
      },
      ctx,
      proof,
    );
  }
  if (transfer.status === "cancelled") {
    return withProof(
      {
        ...base,
        summary: sent
          ? `You undid this payment. ${amount} went back to your balance and ${other} received nothing.`
          : `${other} undid this payment before the window closed, so no money moved to you.`,
        statusLabel: "Undone",
        tone: "neutral",
      },
      ctx,
      "Opens the transaction that undid this payment.",
    );
  }
  return withProof(
    {
      ...base,
      summary: `${amount} is held safely in escrow until the undo window ends.`,
      statusLabel: "In undo window",
      tone: "pending",
    },
    ctx,
    "Opens the transaction that started this payment.",
  );
}

export function mandateReceipt(mandate: MandateView, ctx: DeriveContext): Receipt {
  const payerIsMe = mandate.role === "payer";
  const other = labelFor(payerIsMe ? mandate.payee : mandate.payer, ctx.me);
  const total = formatUSDC(mandate.totalCharged);

  return withProof(
    {
      id: `subscription-view-${mandate.id}`,
      kind: "subscription",
      refId: mandate.id.toString(),
      event: "charged",
      title: mandate.label || "Subscription",
      summary: payerIsMe
        ? `${other} has charged you ${total} in total under this subscription. Each charge is capped at ${formatUSDC(mandate.maxAmountPerPeriod)} ${formatEvery(mandate.periodSeconds)}.`
        : `You have collected ${total} in total from ${other} under this subscription.`,
      amount: mandate.totalCharged,
      direction: payerIsMe ? "out" : "in",
      statusLabel: mandate.active ? "Active" : "Revoked",
      tone: mandate.active ? "success" : "danger",
      at: mandate.lastChargedAt,
      atLabel: "Last charged",
      hash: null,
      hashNote: null,
      simulated: ctx.simulated,
      details: [
        { label: payerIsMe ? "Paid to" : "Paid by", value: other },
        { label: "Spending cap", value: `${formatUSDC(mandate.maxAmountPerPeriod)} ${formatEvery(mandate.periodSeconds)}` },
        { label: "Total charged", value: total },
        { label: "Reference", value: `Subscription #${mandate.id}` },
      ],
    },
    ctx,
    "Opens the transaction for the most recent charge.",
  );
}

/** "Dec 8, 2026, 8:10 PM", or a dash when a receipt has no real date (a never-charged subscription). */
export function receiptDate(receipt: Pick<Receipt, "at">): string {
  return receipt.at > 0 ? formatDateTime(receipt.at) : "Not charged yet";
}

/* -------------------------------------------------------------------------- */
/*                         Saving receipts on this device                     */
/* -------------------------------------------------------------------------- */

type StoredReceipt = Omit<Receipt, "amount"> & { amount: string | null };

const KINDS: readonly ReceiptKind[] = ["pool", "transfer", "subscription", "funds"];

export function serializeReceipts(receipts: readonly Receipt[]): string {
  const plain: StoredReceipt[] = receipts.map((receipt) => ({
    ...receipt,
    amount: receipt.amount === null ? null : receipt.amount.toString(),
  }));
  return JSON.stringify(plain);
}

export function parseReceipts(raw: string | null): Receipt[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const result: Receipt[] = [];
    for (const entry of data as Array<Partial<StoredReceipt>>) {
      if (
        !entry ||
        typeof entry.id !== "string" ||
        typeof entry.title !== "string" ||
        typeof entry.at !== "number" ||
        !KINDS.includes(entry.kind as ReceiptKind)
      ) {
        continue;
      }
      result.push({
        id: entry.id,
        kind: entry.kind as ReceiptKind,
        refId: entry.refId ?? null,
        event: entry.event ?? "",
        title: entry.title,
        summary: entry.summary ?? "",
        amount: typeof entry.amount === "string" && /^\d+$/.test(entry.amount) ? BigInt(entry.amount) : null,
        direction: entry.direction ?? "none",
        statusLabel: entry.statusLabel ?? "",
        tone: entry.tone ?? "neutral",
        at: entry.at,
        atLabel: entry.atLabel ?? "Date",
        hash: typeof entry.hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(entry.hash) ? (entry.hash as Hex) : null,
        hashNote: entry.hashNote ?? null,
        simulated: Boolean(entry.simulated),
        details: Array.isArray(entry.details) ? entry.details : [],
      });
    }
    return result;
  } catch {
    return [];
  }
}
