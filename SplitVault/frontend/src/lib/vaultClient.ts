import { createPublicClient, encodeFunctionData, http, parseEventLogs, type Address, type Hex, type TransactionReceipt } from "viem";
import { baseSepolia } from "viem/chains";

import { demoUsdcAbi, groupPoolEscrowAbi, recurringAllowanceAbi, reversibleTransferAbi } from "../abi";
import { RPC_URL, nowSeconds, sameAddress, txUrl, type ContractAddresses } from "./contracts";
import { deriveMandate, derivePool, deriveTransfer, latestIds } from "./derive";
import { VaultError, fail, toVaultError } from "./errors";
import type {
  Call,
  CreateMandateInput,
  CreatePoolInput,
  GasMode,
  InitiateTransferInput,
  MandateView,
  PoolView,
  TransferView,
  TxResult,
  VaultBackend,
} from "./types";

/* -------------------------------------------------------------------------- */
/*                                  Plumbing                                  */
/* -------------------------------------------------------------------------- */

export function createVaultPublicClient(rpcUrl: string = RPC_URL) {
  // `batch: true` folds the many small reads behind fetchPools() etc. into one HTTP request.
  return createPublicClient({ chain: baseSepolia, transport: http(rpcUrl, { batch: true }) });
}
export type VaultPublicClient = ReturnType<typeof createVaultPublicClient>;

/**
 * How transactions leave the app. A smart-wallet sender batches all calls into one gasless
 * UserOperation; a plain wallet sends them one after another.
 */
export interface TxSender {
  readonly address: Address;
  readonly gasMode: GasMode;
  /** Execute `calls` in order and resolve with the hash of the transaction that carried the last one. */
  sendCalls(calls: readonly Call[]): Promise<Hex>;
}

/** Sender for wallets that can't batch: sends each call and waits for it before sending the next. */
export function createSequentialSender(options: {
  address: Address;
  gasMode: GasMode;
  send: (call: Call) => Promise<Hex>;
  waitForReceipt: (hash: Hex) => Promise<unknown>;
}): TxSender {
  return {
    address: options.address,
    gasMode: options.gasMode,
    async sendCalls(calls) {
      let last: Hex | undefined;
      for (const call of calls) {
        last = await options.send(call);
        await options.waitForReceipt(last);
      }
      if (!last) throw new VaultError("Nothing to send.", "unknown");
      return last;
    },
  };
}

export interface VaultClientOptions {
  publicClient: VaultPublicClient;
  sender: TxSender;
  addresses: ContractAddresses;
  /** Unix-seconds clock; injectable for tests. */
  now?: () => number;
}

const LIST_LIMIT = 50;
const SCAN_LIMIT = 200;
const DEFAULT_UNDO_WINDOW_SECONDS = 600;
const DEFAULT_PERIODS_TO_COVER = 12;

/* -------------------------------------------------------------------------- */
/*                                 VaultClient                                */
/* -------------------------------------------------------------------------- */

/**
 * On-chain implementation of {@link VaultBackend} for one signed-in user.
 *
 * Every write follows the same shape: preflight (`eth_call`, so a doomed action fails with a
 * friendly message before the user is bothered) -> send (approval + action batched when the wallet
 * supports it) -> wait for the receipt -> verify the expected event was emitted. The event check
 * matters for smart wallets, where a reverted UserOperation can still land in a successful bundle.
 */
export class VaultClient implements VaultBackend {
  private readonly pc: VaultPublicClient;
  private readonly sender: TxSender;
  private readonly a: ContractAddresses;
  private readonly now: () => number;

  constructor(options: VaultClientOptions) {
    this.pc = options.publicClient;
    this.sender = options.sender;
    this.a = options.addresses;
    this.now = options.now ?? nowSeconds;
  }

  get address(): Address {
    return this.sender.address;
  }

  get gasMode(): GasMode {
    return this.sender.gasMode;
  }

  /* ------------------------------- internals ------------------------------ */

  private ok<T>(hash: Hex, data: T): TxResult<T> {
    return { hash, explorerUrl: txUrl(hash), simulated: false, data };
  }

  private notConfirmed(): VaultError {
    return new VaultError("That didn't go through and nothing was changed. Please try again.", "not-confirmed");
  }

  private logsFrom(receipt: TransactionReceipt, address: Address) {
    return receipt.logs.filter((log) => sameAddress(log.address, address));
  }

  /** Dry-run `data` against `to` as the user. Optionally tolerate "approval not granted yet". */
  private async preflight(to: Address, data: Hex, options: { approvalPending?: boolean } = {}): Promise<void> {
    try {
      await this.pc.call({ account: this.address, to, data });
    } catch (error) {
      const friendly = toVaultError(error);
      if (options.approvalPending && friendly.code === "ERC20InsufficientAllowance") return;
      throw friendly;
    }
  }

  private async send(calls: Call[]): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
    const hash = await this.sender.sendCalls(calls);
    const receipt = await this.pc.waitForTransactionReceipt({ hash });
    return { hash, receipt };
  }

  private async allowance(spender: Address): Promise<bigint> {
    return this.pc.readContract({
      address: this.a.usdc,
      abi: demoUsdcAbi,
      functionName: "allowance",
      args: [this.address, spender],
    });
  }

  private approveCall(spender: Address, amount: bigint): Call {
    return {
      to: this.a.usdc,
      data: encodeFunctionData({ abi: demoUsdcAbi, functionName: "approve", args: [spender, amount] }),
    };
  }

  private async assertBalance(amount: bigint): Promise<void> {
    const balance = await this.getBalance();
    if (balance < amount) fail("ERC20InsufficientBalance", this.address, balance, amount);
  }

  /* --------------------------------- USDC --------------------------------- */

  async getBalance(): Promise<bigint> {
    return this.pc.readContract({
      address: this.a.usdc,
      abi: demoUsdcAbi,
      functionName: "balanceOf",
      args: [this.address],
    });
  }

  async getFaucetAvailableAt(): Promise<number> {
    const at = await this.pc.readContract({
      address: this.a.usdc,
      abi: demoUsdcAbi,
      functionName: "faucetAvailableAt",
      args: [this.address],
    });
    return Number(at);
  }

  async claimFaucet(): Promise<TxResult> {
    const data = encodeFunctionData({ abi: demoUsdcAbi, functionName: "faucet" });
    await this.preflight(this.a.usdc, data);

    const { hash, receipt } = await this.send([{ to: this.a.usdc, data }]);
    const logs = parseEventLogs({
      abi: demoUsdcAbi,
      eventName: "FaucetClaimed",
      logs: this.logsFrom(receipt, this.a.usdc),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  /* ------------------------------ Group pools ----------------------------- */

  async createPool(input: CreatePoolInput): Promise<TxResult<{ poolId: bigint }>> {
    const data = encodeFunctionData({
      abi: groupPoolEscrowAbi,
      functionName: "createPool",
      args: [
        input.title,
        input.vendor,
        input.targetAmount,
        BigInt(input.expectedParticipants),
        BigInt(input.durationSeconds),
      ],
    });
    await this.preflight(this.a.groupPool, data);

    const { hash, receipt } = await this.send([{ to: this.a.groupPool, data }]);
    const [created] = parseEventLogs({
      abi: groupPoolEscrowAbi,
      eventName: "PoolCreated",
      logs: this.logsFrom(receipt, this.a.groupPool),
    });
    if (!created) throw this.notConfirmed();
    return this.ok(hash, { poolId: created.args.poolId });
  }

  async contributeToPool(poolId: bigint, amount: bigint): Promise<TxResult> {
    await this.assertBalance(amount);

    const needsApproval = (await this.allowance(this.a.groupPool)) < amount;
    const data = encodeFunctionData({ abi: groupPoolEscrowAbi, functionName: "contribute", args: [poolId, amount] });
    await this.preflight(this.a.groupPool, data, { approvalPending: needsApproval });

    const calls: Call[] = [
      ...(needsApproval ? [this.approveCall(this.a.groupPool, amount)] : []),
      { to: this.a.groupPool, data },
    ];
    const { hash, receipt } = await this.send(calls);
    const logs = parseEventLogs({
      abi: groupPoolEscrowAbi,
      eventName: "Contributed",
      logs: this.logsFrom(receipt, this.a.groupPool),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  async claimPoolRefund(poolId: bigint): Promise<TxResult> {
    const data = encodeFunctionData({ abi: groupPoolEscrowAbi, functionName: "claimRefund", args: [poolId] });
    await this.preflight(this.a.groupPool, data);

    const { hash, receipt } = await this.send([{ to: this.a.groupPool, data }]);
    const logs = parseEventLogs({
      abi: groupPoolEscrowAbi,
      eventName: "RefundClaimed",
      logs: this.logsFrom(receipt, this.a.groupPool),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  async cancelPool(poolId: bigint): Promise<TxResult> {
    const data = encodeFunctionData({ abi: groupPoolEscrowAbi, functionName: "cancelPool", args: [poolId] });
    await this.preflight(this.a.groupPool, data);

    const { hash, receipt } = await this.send([{ to: this.a.groupPool, data }]);
    const logs = parseEventLogs({
      abi: groupPoolEscrowAbi,
      eventName: "PoolCancelled",
      logs: this.logsFrom(receipt, this.a.groupPool),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  /** Newest pools first (up to 50), each with the connected user's contribution and action flags. */
  async fetchPools(): Promise<PoolView[]> {
    const count = await this.pc.readContract({
      address: this.a.groupPool,
      abi: groupPoolEscrowAbi,
      functionName: "poolCount",
    });
    const now = this.now();

    return Promise.all(
      latestIds(count, LIST_LIMIT).map(async (id) => {
        const [raw, mine] = await Promise.all([
          this.pc.readContract({ address: this.a.groupPool, abi: groupPoolEscrowAbi, functionName: "getPool", args: [id] }),
          this.pc.readContract({
            address: this.a.groupPool,
            abi: groupPoolEscrowAbi,
            functionName: "contributions",
            args: [id, this.address],
          }),
        ]);
        return derivePool(raw, this.address, mine, now);
      }),
    );
  }

  /* ------------------------- Mistake-proof transfers ---------------------- */

  async initiateTransfer(input: InitiateTransferInput): Promise<TxResult<{ transferId: bigint }>> {
    await this.assertBalance(input.amount);

    const needsApproval = (await this.allowance(this.a.reversibleTransfer)) < input.amount;
    const data = encodeFunctionData({
      abi: reversibleTransferAbi,
      functionName: "initiateTransfer",
      args: [
        input.recipient,
        input.amount,
        BigInt(input.undoWindowSeconds ?? DEFAULT_UNDO_WINDOW_SECONDS),
        input.note ?? "",
      ],
    });
    await this.preflight(this.a.reversibleTransfer, data, { approvalPending: needsApproval });

    const calls: Call[] = [
      ...(needsApproval ? [this.approveCall(this.a.reversibleTransfer, input.amount)] : []),
      { to: this.a.reversibleTransfer, data },
    ];
    const { hash, receipt } = await this.send(calls);
    const [initiated] = parseEventLogs({
      abi: reversibleTransferAbi,
      eventName: "TransferInitiated",
      logs: this.logsFrom(receipt, this.a.reversibleTransfer),
    });
    if (!initiated) throw this.notConfirmed();
    return this.ok(hash, { transferId: initiated.args.transferId });
  }

  async cancelTransfer(transferId: bigint): Promise<TxResult> {
    const data = encodeFunctionData({ abi: reversibleTransferAbi, functionName: "cancelTransfer", args: [transferId] });
    await this.preflight(this.a.reversibleTransfer, data);

    const { hash, receipt } = await this.send([{ to: this.a.reversibleTransfer, data }]);
    const logs = parseEventLogs({
      abi: reversibleTransferAbi,
      eventName: "TransferCancelled",
      logs: this.logsFrom(receipt, this.a.reversibleTransfer),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  async finalizeTransfer(transferId: bigint): Promise<TxResult> {
    return this.release("finalizeTransfer", transferId);
  }

  async confirmTransferNow(transferId: bigint): Promise<TxResult> {
    return this.release("confirmImmediate", transferId);
  }

  private async release(functionName: "finalizeTransfer" | "confirmImmediate", transferId: bigint): Promise<TxResult> {
    const data = encodeFunctionData({ abi: reversibleTransferAbi, functionName, args: [transferId] });
    await this.preflight(this.a.reversibleTransfer, data);

    const { hash, receipt } = await this.send([{ to: this.a.reversibleTransfer, data }]);
    const logs = parseEventLogs({
      abi: reversibleTransferAbi,
      eventName: "TransferFinalized",
      logs: this.logsFrom(receipt, this.a.reversibleTransfer),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  /** Transfers the user sent or received, newest first (scans the latest 200 on-chain, returns up to 50). */
  async fetchTransfers(): Promise<TransferView[]> {
    const count = await this.pc.readContract({
      address: this.a.reversibleTransfer,
      abi: reversibleTransferAbi,
      functionName: "transferCount",
    });
    const now = this.now();

    const all = await Promise.all(
      latestIds(count, SCAN_LIMIT).map((id) =>
        this.pc.readContract({
          address: this.a.reversibleTransfer,
          abi: reversibleTransferAbi,
          functionName: "getTransfer",
          args: [id],
        }),
      ),
    );
    return all
      .filter((raw) => sameAddress(raw.sender, this.address) || sameAddress(raw.recipient, this.address))
      .slice(0, LIST_LIMIT)
      .map((raw) => deriveTransfer(raw, this.address, now));
  }

  /* ----------------------------- Recurring mandates ----------------------- */

  async createMandate(input: CreateMandateInput): Promise<TxResult<{ mandateId: bigint }>> {
    const periods = input.periodsToCover ?? DEFAULT_PERIODS_TO_COVER;
    if (!Number.isInteger(periods) || periods < 1) {
      throw new VaultError("Choose how many billing periods to cover (at least 1).", "invalid-input");
    }

    const data = encodeFunctionData({
      abi: recurringAllowanceAbi,
      functionName: "createMandate",
      args: [input.payee, input.label, input.maxAmountPerPeriod, BigInt(input.periodSeconds)],
    });
    await this.preflight(this.a.recurringAllowance, data);

    // One allowance is shared by all of the user's mandates, so top it up rather than overwrite it.
    const bound = input.maxAmountPerPeriod * BigInt(periods);
    const topUp = (await this.allowance(this.a.recurringAllowance)) + bound;

    const { hash, receipt } = await this.send([
      this.approveCall(this.a.recurringAllowance, topUp),
      { to: this.a.recurringAllowance, data },
    ]);
    const [created] = parseEventLogs({
      abi: recurringAllowanceAbi,
      eventName: "MandateCreated",
      logs: this.logsFrom(receipt, this.a.recurringAllowance),
    });
    if (!created) throw this.notConfirmed();
    return this.ok(hash, { mandateId: created.args.mandateId });
  }

  async chargeMandate(mandateId: bigint, amount: bigint): Promise<TxResult> {
    const data = encodeFunctionData({
      abi: recurringAllowanceAbi,
      functionName: "executeCharge",
      args: [mandateId, amount],
    });
    await this.preflight(this.a.recurringAllowance, data);

    const { hash, receipt } = await this.send([{ to: this.a.recurringAllowance, data }]);
    const logs = parseEventLogs({
      abi: recurringAllowanceAbi,
      eventName: "MandateCharged",
      logs: this.logsFrom(receipt, this.a.recurringAllowance),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  /**
   * The contract only lets the payee pull money, so a payer testing their own subscription needs the
   * demo merchant to make the charge. That wallet's key lives on the server (never in the browser):
   * see `app/api/demo-merchant/charge/route.ts`. If the user is the payee this is a normal charge.
   */
  async simulateMerchantCharge(mandateId: bigint, amount: bigint): Promise<TxResult> {
    const mandate = await this.pc.readContract({
      address: this.a.recurringAllowance,
      abi: recurringAllowanceAbi,
      functionName: "getMandate",
      args: [mandateId],
    });
    if (sameAddress(mandate.payee, this.address)) return this.chargeMandate(mandateId, amount);
    if (!sameAddress(mandate.payer, this.address)) fail("Unauthorized");

    const { getAccessToken } = await import("@privy-io/react-auth");
    const token = await getAccessToken();

    if (!token) {
      throw new VaultError("Sign in to continue.", "unauthorized");
    }

    let response: Response;
    try {
      response = await fetch("/api/demo-merchant/charge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ mandateId: mandateId.toString(), amount: amount.toString() }),
      });
    } catch (error) {
      throw toVaultError(error);
    }

    const body = (await response.json().catch(() => null)) as { hash?: string; error?: string; code?: string } | null;
    if (!response.ok || !body?.hash || !/^0x[0-9a-fA-F]{64}$/.test(body.hash)) {
      throw new VaultError(
        body?.error ?? "The demo merchant couldn't make that charge. Please try again.",
        body?.code ?? "merchant",
      );
    }
    return this.ok(body.hash as Hex, undefined);
  }

  async revokeMandate(mandateId: bigint): Promise<TxResult> {
    const data = encodeFunctionData({ abi: recurringAllowanceAbi, functionName: "revokeMandate", args: [mandateId] });
    await this.preflight(this.a.recurringAllowance, data);

    const { hash, receipt } = await this.send([{ to: this.a.recurringAllowance, data }]);
    const logs = parseEventLogs({
      abi: recurringAllowanceAbi,
      eventName: "MandateRevoked",
      logs: this.logsFrom(receipt, this.a.recurringAllowance),
    });
    if (logs.length === 0) throw this.notConfirmed();
    return this.ok(hash, undefined);
  }

  /** Mandates where the user is payer or payee, newest first (scans the latest 200, returns up to 50). */
  async fetchMandates(): Promise<MandateView[]> {
    const count = await this.pc.readContract({
      address: this.a.recurringAllowance,
      abi: recurringAllowanceAbi,
      functionName: "mandateCount",
    });
    const now = this.now();

    const all = await Promise.all(
      latestIds(count, SCAN_LIMIT).map((id) =>
        this.pc.readContract({
          address: this.a.recurringAllowance,
          abi: recurringAllowanceAbi,
          functionName: "getMandate",
          args: [id],
        }),
      ),
    );
    return all
      .filter((raw) => sameAddress(raw.payer, this.address) || sameAddress(raw.payee, this.address))
      .slice(0, LIST_LIMIT)
      .map((raw) => deriveMandate(raw, this.address, now));
  }
}
