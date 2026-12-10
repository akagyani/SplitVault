import type { Address } from "viem";

import { sameAddress } from "./contracts";
import type {
  MandateView,
  PoolStatus,
  PoolView,
  RawMandate,
  RawPool,
  RawTransfer,
  TransferStatus,
  TransferView,
} from "./types";

/**
 * Pure functions that turn raw on-chain records into UI-ready views. Shared by the real
 * `VaultClient` and the Demo Mode engine so both produce identical flags.
 */

export function derivePool(raw: RawPool, user: Address | null, myContribution: bigint, now: number): PoolView {
  const deadline = Number(raw.deadline);
  const expired = !raw.settled && !raw.cancelled && now > deadline;
  const refundsOpen = !raw.settled && (raw.cancelled || now > deadline);

  const status: PoolStatus = raw.settled ? "funded" : raw.cancelled ? "cancelled" : expired ? "expired" : "open";
  const isCreator = sameAddress(raw.creator, user);
  const progress = raw.targetAmount > 0n ? Number((raw.totalDeposited * 10_000n) / raw.targetAmount) / 100 : 0;

  return {
    id: raw.id,
    creator: raw.creator,
    vendor: raw.vendor,
    title: raw.title,
    targetAmount: raw.targetAmount,
    totalDeposited: raw.totalDeposited,
    deadline,
    expectedParticipants: Number(raw.expectedParticipants),
    participantCount: Number(raw.participantCount),
    status,
    progressPct: Math.min(100, progress),
    myContribution,
    isCreator,
    canContribute: status === "open",
    canRefund: refundsOpen && myContribution > 0n,
    canCancel: isCreator && status === "open",
  };
}

const TRANSFER_STATUS: Record<number, TransferStatus> = { 0: "pending", 1: "finalized", 2: "cancelled" };

export function deriveTransfer(raw: RawTransfer, user: Address | null, now: number): TransferView {
  const unlockTime = Number(raw.unlockTime);
  const status = TRANSFER_STATUS[raw.status] ?? "cancelled";
  const pending = status === "pending";
  const isSender = sameAddress(raw.sender, user);

  return {
    id: raw.id,
    sender: raw.sender,
    recipient: raw.recipient,
    amount: raw.amount,
    note: raw.note,
    createdAt: Number(raw.createdAt),
    unlockTime,
    status,
    role: isSender ? "sender" : "recipient",
    secondsLeft: pending ? Math.max(0, unlockTime - now) : 0,
    canCancel: isSender && pending && now < unlockTime,
    canConfirmNow: isSender && pending && now < unlockTime,
    canFinalize: pending && now >= unlockTime,
  };
}

export function deriveMandate(raw: RawMandate, user: Address | null, now: number): MandateView {
  const periodSeconds = Number(raw.periodSeconds);
  const lastChargedAt = Number(raw.lastChargedAt);
  const nextChargeAt = lastChargedAt === 0 ? 0 : lastChargedAt + periodSeconds;
  const isPayee = sameAddress(raw.payee, user);
  const isPayer = sameAddress(raw.payer, user);

  return {
    id: raw.id,
    payer: raw.payer,
    payee: raw.payee,
    label: raw.label,
    maxAmountPerPeriod: raw.maxAmountPerPeriod,
    periodSeconds,
    lastChargedAt,
    totalCharged: raw.totalCharged,
    active: raw.active,
    role: isPayer ? "payer" : "payee",
    nextChargeAt,
    canCharge: raw.active && isPayee && now >= nextChargeAt,
    canRevoke: raw.active && isPayer,
  };
}

/** Newest-first ids, at most `limit` of them, for a counter that starts at 1. */
export function latestIds(count: bigint, limit: number): bigint[] {
  const ids: bigint[] = [];
  for (let id = count; id >= 1n && ids.length < limit; id--) ids.push(id);
  return ids;
}
