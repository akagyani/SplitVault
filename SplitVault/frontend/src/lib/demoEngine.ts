import type { Address } from "viem";

import { nowSeconds, sameAddress } from "./contracts";
import { deriveMandate, derivePool, deriveTransfer, latestIds } from "./derive";
import {
  DEMO_ALICE,
  DEMO_BOB,
  DEMO_CAFE,
  DEMO_DIA,
  DEMO_DIRECTORY,
  DEMO_GYM,
  DEMO_RESTAURANT,
  DEMO_USER,
} from "./directory";
import { fail } from "./errors";
import type {
  CreateMandateInput,
  CreatePoolInput,
  InitiateTransferInput,
  MandateView,
  PoolView,
  RawMandate,
  RawPool,
  RawTransfer,
  TransferView,
  TxResult,
  VaultBackend,
} from "./types";

/* -------------------------------------------------------------------------- */
/*                         Demo cast (see directory.ts)                       */
/* -------------------------------------------------------------------------- */

export { DEMO_USER, DEMO_DIRECTORY };

const ALICE = DEMO_ALICE;
const BOB = DEMO_BOB;
const DIA = DEMO_DIA;
const RESTAURANT = DEMO_RESTAURANT;
const CAFE = DEMO_CAFE;
const GYM = DEMO_GYM;
const ZERO: Address = "0x0000000000000000000000000000000000000000";

const USDC = (whole: number): bigint => BigInt(whole) * 1_000_000n;

/* -------------------------------------------------------------------------- */
/*                                   Engine                                   */
/* -------------------------------------------------------------------------- */

const FAUCET_AMOUNT = USDC(100);
const FAUCET_COOLDOWN = 60;
const DAY = 86_400;

export interface DemoEngineOptions {
  /** Simulated network delay for writes, in ms. Default 450; use 0 in tests. */
  latencyMs?: number;
  /** Real clock in unix seconds; injectable for tests. */
  now?: () => number;
}

/**
 * In-memory simulation of the four contracts for one demo user. It enforces the same rules (and
 * produces the same friendly errors) as the real contracts, so Demo Mode previews behave honestly.
 * Nothing here touches a network.
 */
export class DemoEngine implements VaultBackend {
  readonly address: Address = DEMO_USER;
  readonly gasMode = "simulated" as const;

  private readonly latencyMs: number;
  private readonly realNow: () => number;
  private clockOffset = 0;

  private balance = 0n;
  private lastFaucetAt = 0;
  private readonly pools = new Map<bigint, RawPool>();
  private readonly contributions = new Map<bigint, Map<string, bigint>>();
  private readonly transfers = new Map<bigint, RawTransfer>();
  private readonly mandates = new Map<bigint, RawMandate>();

  constructor(options: DemoEngineOptions = {}) {
    this.latencyMs = options.latencyMs ?? 450;
    this.realNow = options.now ?? nowSeconds;
    this.seed();
  }

  /** Simulated "now" (real clock plus any fast-forward). */
  now(): number {
    return this.realNow() + this.clockOffset;
  }

  /** Seconds the simulated clock is ahead of the real one. */
  get clockOffsetSeconds(): number {
    return this.clockOffset;
  }

  /** Jump the simulated clock forward - preview deadlines, refunds and undo windows instantly. */
  advanceTime(seconds: number): void {
    this.clockOffset += Math.max(0, Math.floor(seconds));
  }

  /* -------------------------------- helpers ------------------------------- */

  private async latency(): Promise<void> {
    if (this.latencyMs > 0) await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
  }

  private ok<T>(data: T): TxResult<T> {
    return { hash: null, explorerUrl: null, simulated: true, data };
  }

  private requirePool(id: bigint): RawPool {
    const pool = this.pools.get(id);
    if (!pool) fail("PoolNotFound", id);
    return pool;
  }

  private requireTransfer(id: bigint): RawTransfer {
    const transfer = this.transfers.get(id);
    if (!transfer) fail("TransferNotFound", id);
    return transfer;
  }

  private requireMandate(id: bigint): RawMandate {
    const mandate = this.mandates.get(id);
    if (!mandate) fail("MandateNotFound", id);
    return mandate;
  }

  private contributionOf(poolId: bigint, who: Address): bigint {
    return this.contributions.get(poolId)?.get(who.toLowerCase()) ?? 0n;
  }

  private setContribution(poolId: bigint, who: Address, amount: bigint): void {
    const book = this.contributions.get(poolId) ?? new Map<string, bigint>();
    book.set(who.toLowerCase(), amount);
    this.contributions.set(poolId, book);
  }

  private debit(amount: bigint): void {
    if (this.balance < amount) fail("ERC20InsufficientBalance", this.address, this.balance, amount);
    this.balance -= amount;
  }

  /* ---------------------------------- seed -------------------------------- */

  private seed(): void {
    const now = this.now();

    // Pools: one the demo user runs, one run by a friend, one already paid out.
    this.addPool({
      creator: DEMO_USER, vendor: RESTAURANT, title: "Team dinner at Spice Table", target: USDC(120),
      deadline: now + 3 * DAY, expected: 4, deposits: [[ALICE, USDC(40)], [BOB, USDC(30)]],
    });
    this.addPool({
      creator: ALICE, vendor: CAFE, title: "Office coffee fund", target: USDC(60),
      deadline: now + DAY, expected: 3, deposits: [[ALICE, USDC(25)], [DIA, USDC(20)]],
    });
    this.addPool({
      creator: BOB, vendor: CAFE, title: "Birthday cake for Dia", target: USDC(50),
      deadline: now + 2 * DAY, expected: 2, deposits: [[DEMO_USER, USDC(20)], [BOB, USDC(30)]], settled: true,
    });

    // Transfers: one coming in (recipient can release after the window), one going out (can still be undone).
    this.addTransfer({ sender: ALICE, recipient: DEMO_USER, amount: USDC(15), note: "Lunch - thanks!", createdAt: now - 120, window: 600 });
    this.addTransfer({ sender: DEMO_USER, recipient: BOB, amount: USDC(5), note: "Coffee run", createdAt: now - 30, window: 600 });

    // Mandates: one the user pays, one the user can charge (to demo a merchant / club pull).
    this.addMandate({ payer: DEMO_USER, payee: GYM, label: "FitClub membership", max: USDC(30), period: 30 * DAY, lastChargedAt: now - 31 * DAY, totalCharged: USDC(60) });
    this.addMandate({ payer: ALICE, payee: DEMO_USER, label: "Study group dues", max: USDC(10), period: 7 * DAY, lastChargedAt: 0, totalCharged: 0n });
  }

  private addPool(p: {
    creator: Address; vendor: Address; title: string; target: bigint; deadline: number; expected: number;
    deposits: Array<[Address, bigint]>; settled?: boolean;
  }): void {
    const id = BigInt(this.pools.size + 1);
    const total = p.deposits.reduce((sum, [, amount]) => sum + amount, 0n);
    this.pools.set(id, {
      id, creator: p.creator, vendor: p.vendor, title: p.title, targetAmount: p.target, totalDeposited: total,
      deadline: BigInt(p.deadline), expectedParticipants: BigInt(p.expected), participantCount: BigInt(p.deposits.length),
      settled: p.settled ?? false, cancelled: false,
    });
    for (const [who, amount] of p.deposits) this.setContribution(id, who, amount);
  }

  private addTransfer(t: { sender: Address; recipient: Address; amount: bigint; note: string; createdAt: number; window: number }): void {
    const id = BigInt(this.transfers.size + 1);
    this.transfers.set(id, {
      id, sender: t.sender, recipient: t.recipient, amount: t.amount, note: t.note,
      createdAt: BigInt(t.createdAt), unlockTime: BigInt(t.createdAt + t.window), status: 0,
    });
  }

  private addMandate(m: { payer: Address; payee: Address; label: string; max: bigint; period: number; lastChargedAt: number; totalCharged: bigint }): void {
    const id = BigInt(this.mandates.size + 1);
    this.mandates.set(id, {
      id, payer: m.payer, payee: m.payee, label: m.label, maxAmountPerPeriod: m.max, periodSeconds: BigInt(m.period),
      lastChargedAt: BigInt(m.lastChargedAt), totalCharged: m.totalCharged, active: true,
    });
  }

  /* ---------------------------------- USDC -------------------------------- */

  async getBalance(): Promise<bigint> {
    return this.balance;
  }

  async getFaucetAvailableAt(): Promise<number> {
    return this.lastFaucetAt === 0 ? 0 : this.lastFaucetAt + FAUCET_COOLDOWN;
  }

  async claimFaucet(): Promise<TxResult> {
    await this.latency();
    const now = this.now();
    const availableAt = this.lastFaucetAt === 0 ? 0 : this.lastFaucetAt + FAUCET_COOLDOWN;
    if (now < availableAt) fail("FaucetCooldownActive", BigInt(availableAt));

    this.lastFaucetAt = now;
    this.balance += FAUCET_AMOUNT;
    return this.ok(undefined);
  }

  /* ------------------------------ Group pools ----------------------------- */

  async createPool(input: CreatePoolInput): Promise<TxResult<{ poolId: bigint }>> {
    await this.latency();
    const titleBytes = new TextEncoder().encode(input.title).length;
    if (titleBytes === 0 || titleBytes > 128) fail("InvalidTitle");
    if (sameAddress(input.vendor, ZERO)) fail("InvalidVendor");
    if (input.targetAmount <= 0n) fail("InvalidTargetAmount");
    if (input.expectedParticipants <= 0) fail("InvalidExpectedParticipants");
    if (input.durationSeconds < 60 || input.durationSeconds > 365 * DAY) {
      fail("InvalidDuration", BigInt(input.durationSeconds), 60n, BigInt(365 * DAY));
    }

    const id = BigInt(this.pools.size + 1);
    this.pools.set(id, {
      id, creator: this.address, vendor: input.vendor, title: input.title, targetAmount: input.targetAmount,
      totalDeposited: 0n, deadline: BigInt(this.now() + input.durationSeconds),
      expectedParticipants: BigInt(input.expectedParticipants), participantCount: 0n, settled: false, cancelled: false,
    });
    return this.ok({ poolId: id });
  }

  async contributeToPool(poolId: bigint, amount: bigint): Promise<TxResult> {
    await this.latency();
    const pool = this.requirePool(poolId);
    if (amount <= 0n) fail("ZeroAmount");
    if (pool.settled) fail("PoolAlreadySettled", poolId);
    if (pool.cancelled) fail("PoolAlreadyCancelled", poolId);
    if (this.now() > Number(pool.deadline)) fail("PoolExpired", poolId, pool.deadline);

    this.debit(amount);
    const previous = this.contributionOf(poolId, this.address);
    if (previous === 0n) pool.participantCount += 1n;
    this.setContribution(poolId, this.address, previous + amount);
    pool.totalDeposited += amount;

    // Reaching the target pays the vendor automatically (the money leaves the simulation).
    if (pool.totalDeposited >= pool.targetAmount) pool.settled = true;
    return this.ok(undefined);
  }

  async claimPoolRefund(poolId: bigint): Promise<TxResult> {
    await this.latency();
    const pool = this.requirePool(poolId);
    const open = !pool.settled && (pool.cancelled || this.now() > Number(pool.deadline));
    if (!open) fail("RefundNotAvailable", poolId);

    const amount = this.contributionOf(poolId, this.address);
    if (amount === 0n) fail("NothingToRefund", poolId, this.address);

    this.setContribution(poolId, this.address, 0n);
    this.balance += amount;
    return this.ok(undefined);
  }

  async cancelPool(poolId: bigint): Promise<TxResult> {
    await this.latency();
    const pool = this.requirePool(poolId);
    if (!sameAddress(pool.creator, this.address)) fail("Unauthorized");
    if (pool.settled) fail("PoolAlreadySettled", poolId);
    if (pool.cancelled) fail("PoolAlreadyCancelled", poolId);

    pool.cancelled = true;
    return this.ok(undefined);
  }

  async fetchPools(): Promise<PoolView[]> {
    const now = this.now();
    return latestIds(BigInt(this.pools.size), 50).map((id) =>
      derivePool(this.requirePool(id), this.address, this.contributionOf(id, this.address), now),
    );
  }

  /* ------------------------- Mistake-proof transfers ---------------------- */

  async initiateTransfer(input: InitiateTransferInput): Promise<TxResult<{ transferId: bigint }>> {
    await this.latency();
    if (sameAddress(input.recipient, ZERO) || sameAddress(input.recipient, this.address)) fail("InvalidRecipient");
    if (input.amount <= 0n) fail("ZeroAmount");
    const note = input.note ?? "";
    const noteBytes = new TextEncoder().encode(note).length;
    if (noteBytes > 280) fail("NoteTooLong", BigInt(noteBytes), 280n);

    this.debit(input.amount);
    const window = Math.min(86_400, Math.max(60, input.undoWindowSeconds ?? 600));
    const now = this.now();
    const id = BigInt(this.transfers.size + 1);
    this.transfers.set(id, {
      id, sender: this.address, recipient: input.recipient, amount: input.amount, note,
      createdAt: BigInt(now), unlockTime: BigInt(now + window), status: 0,
    });
    return this.ok({ transferId: id });
  }

  async cancelTransfer(transferId: bigint): Promise<TxResult> {
    await this.latency();
    const t = this.requireTransfer(transferId);
    if (!sameAddress(t.sender, this.address)) fail("Unauthorized");
    if (t.status !== 0) fail("NotPending", transferId, BigInt(t.status));
    if (this.now() >= Number(t.unlockTime)) fail("UndoWindowClosed", transferId, t.unlockTime);

    t.status = 2;
    this.balance += t.amount;
    return this.ok(undefined);
  }

  async finalizeTransfer(transferId: bigint): Promise<TxResult> {
    await this.latency();
    const t = this.requireTransfer(transferId);
    if (t.status !== 0) fail("NotPending", transferId, BigInt(t.status));
    if (this.now() < Number(t.unlockTime)) fail("UndoWindowStillOpen", transferId, t.unlockTime);

    this.pay(t);
    return this.ok(undefined);
  }

  async confirmTransferNow(transferId: bigint): Promise<TxResult> {
    await this.latency();
    const t = this.requireTransfer(transferId);
    if (!sameAddress(t.sender, this.address)) fail("Unauthorized");
    if (t.status !== 0) fail("NotPending", transferId, BigInt(t.status));

    this.pay(t);
    return this.ok(undefined);
  }

  private pay(t: RawTransfer): void {
    t.status = 1;
    if (sameAddress(t.recipient, this.address)) this.balance += t.amount;
  }

  async fetchTransfers(): Promise<TransferView[]> {
    const now = this.now();
    return latestIds(BigInt(this.transfers.size), 200)
      .map((id) => this.requireTransfer(id))
      .filter((t) => sameAddress(t.sender, this.address) || sameAddress(t.recipient, this.address))
      .map((t) => deriveTransfer(t, this.address, now));
  }

  /* ----------------------------- Recurring mandates ----------------------- */

  async createMandate(input: CreateMandateInput): Promise<TxResult<{ mandateId: bigint }>> {
    await this.latency();
    if (sameAddress(input.payee, ZERO) || sameAddress(input.payee, this.address)) fail("InvalidPayee");
    if (input.maxAmountPerPeriod <= 0n) fail("InvalidMaxAmount");
    if (input.periodSeconds < 1 || input.periodSeconds > 365 * DAY) fail("InvalidPeriod", BigInt(input.periodSeconds), BigInt(365 * DAY));
    const labelBytes = new TextEncoder().encode(input.label).length;
    if (labelBytes > 100) fail("LabelTooLong", BigInt(labelBytes), 100n);

    const id = BigInt(this.mandates.size + 1);
    this.mandates.set(id, {
      id, payer: this.address, payee: input.payee, label: input.label, maxAmountPerPeriod: input.maxAmountPerPeriod,
      periodSeconds: BigInt(input.periodSeconds), lastChargedAt: 0n, totalCharged: 0n, active: true,
    });
    return this.ok({ mandateId: id });
  }

  async chargeMandate(mandateId: bigint, amount: bigint): Promise<TxResult> {
    await this.latency();
    const m = this.requireMandate(mandateId);
    if (!sameAddress(m.payee, this.address)) fail("Unauthorized");
    if (!m.active) fail("MandateNotActive", mandateId);
    if (amount <= 0n) fail("ZeroAmount");
    if (amount > m.maxAmountPerPeriod) fail("AmountExceedsMax", amount, m.maxAmountPerPeriod);
    const availableAt = m.lastChargedAt === 0n ? 0 : Number(m.lastChargedAt + m.periodSeconds);
    if (this.now() < availableAt) fail("PeriodNotElapsed", mandateId, BigInt(availableAt));

    m.lastChargedAt = BigInt(this.now());
    m.totalCharged += amount;
    this.balance += amount; // the user is the payee here
    return this.ok(undefined);
  }

  /** The user's own subscription charged by "the merchant": same rules as the contract, paid from the user's balance. */
  async simulateMerchantCharge(mandateId: bigint, amount: bigint): Promise<TxResult> {
    const m = this.requireMandate(mandateId);
    if (sameAddress(m.payee, this.address)) return this.chargeMandate(mandateId, amount);

    await this.latency();
    if (!sameAddress(m.payer, this.address)) fail("Unauthorized");
    if (!m.active) fail("MandateNotActive", mandateId);
    if (amount <= 0n) fail("ZeroAmount");
    if (amount > m.maxAmountPerPeriod) fail("AmountExceedsMax", amount, m.maxAmountPerPeriod);
    const availableAt = m.lastChargedAt === 0n ? 0 : Number(m.lastChargedAt + m.periodSeconds);
    if (this.now() < availableAt) fail("PeriodNotElapsed", mandateId, BigInt(availableAt));

    this.debit(amount);
    m.lastChargedAt = BigInt(this.now());
    m.totalCharged += amount;
    return this.ok(undefined);
  }

  async revokeMandate(mandateId: bigint): Promise<TxResult> {
    await this.latency();
    const m = this.requireMandate(mandateId);
    if (!sameAddress(m.payer, this.address)) fail("Unauthorized");
    if (!m.active) fail("MandateNotActive", mandateId);

    m.active = false;
    return this.ok(undefined);
  }

  async fetchMandates(): Promise<MandateView[]> {
    const now = this.now();
    return latestIds(BigInt(this.mandates.size), 200)
      .map((id) => this.requireMandate(id))
      .filter((m) => sameAddress(m.payer, this.address) || sameAddress(m.payee, this.address))
      .map((m) => deriveMandate(m, this.address, now));
  }
}
