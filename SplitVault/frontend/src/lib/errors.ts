import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Abi, type Hex } from "viem";

import { demoUsdcAbi, groupPoolEscrowAbi, recurringAllowanceAbi, reversibleTransferAbi } from "../abi";
import { formatDuration, formatTimeLeft, formatUSDC } from "./contracts";

/**
 * Every failure the UI can see is a `VaultError` whose `message` is already plain English:
 * no hex strings, selectors or stack traces. The original error stays on `.cause` for debugging.
 */
export class VaultError extends Error {
  /** Contract error name (e.g. `PoolExpired`) or a category: rejected | gas | sponsorship | network | not-confirmed | unknown. */
  readonly code: string;

  constructor(message: string, code = "unknown", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "VaultError";
    this.code = code;
  }
}

export function isVaultError(value: unknown): value is VaultError {
  return value instanceof VaultError;
}

/* -------------------------------------------------------------------------- */
/*                         Contract error -> plain English                    */
/* -------------------------------------------------------------------------- */

const big = (value: unknown): bigint => (typeof value === "bigint" ? value : 0n);
const num = (value: unknown): number => Number(big(value));

type Describe = (args: readonly unknown[]) => string;

const MESSAGES: Record<string, Describe> = {
  // DemoUSDC
  FaucetCooldownActive: ([availableAt]) => `The faucet is cooling down. Try again in ${formatTimeLeft(num(availableAt))}.`,
  MintCapExceeded: () => "That's more than the demo faucet allows in one go.",

  // Shared
  ZeroAmount: () => "Enter an amount greater than $0.",
  InvalidToken: () => "The payment token isn't configured correctly.",
  Unauthorized: () => "Only the person who owns this can do that.",
  InvalidRecipient: () => "Choose a different recipient - it can't be empty or your own address.",

  // GroupPoolEscrow
  PoolNotFound: () => "We couldn't find that pool.",
  InvalidTitle: () => "Give it a title (up to 128 characters).",
  InvalidVendor: () => "Choose a valid vendor address.",
  InvalidTargetAmount: () => "Set a target amount greater than $0.",
  InvalidExpectedParticipants: () => "Expect at least one participant.",
  InvalidDuration: ([, min, max]) => `Pick a deadline between ${formatDuration(num(min))} and ${formatDuration(num(max))}.`,
  PoolAlreadySettled: () => "This pool is already fully funded and paid out.",
  PoolAlreadyCancelled: () => "This pool was cancelled.",
  PoolExpired: () => "This pool's deadline has passed, so it's no longer accepting contributions.",
  RefundNotAvailable: () => "Refunds open once the deadline passes or if the creator cancels the pool.",
  NothingToRefund: () => "You have nothing left to refund from this pool.",

  // ReversibleTransfer
  TransferNotFound: () => "We couldn't find that transfer.",
  NoteTooLong: ([, max]) => `That note is too long (max ${num(max)} characters).`,
  NotPending: () => "This transfer has already been completed or cancelled.",
  UndoWindowClosed: () => "The undo window has closed, so this payment can't be cancelled anymore.",
  UndoWindowStillOpen: ([, unlockTime]) => `Still inside the undo window. It can be released in ${formatTimeLeft(num(unlockTime))}.`,

  // RecurringAllowance
  MandateNotFound: () => "We couldn't find that mandate.",
  InvalidPayee: () => "Choose a different payee - it can't be empty or your own address.",
  InvalidMaxAmount: () => "Set a per-period limit greater than $0.",
  InvalidPeriod: ([, max]) => `Pick a billing period between 1 second and ${formatDuration(num(max))}.`,
  LabelTooLong: ([, max]) => `That label is too long (max ${num(max)} characters).`,
  MandateNotActive: () => "This mandate has been revoked.",
  AmountExceedsMax: ([, max]) => `That's above the mandate's limit of ${formatUSDC(big(max))} per period.`,
  PeriodNotElapsed: ([, availableAt]) => `Already charged for this period. The next charge opens in ${formatTimeLeft(num(availableAt))}.`,

  // OpenZeppelin ERC-20 / SafeERC20
  ERC20InsufficientBalance: ([, balance, needed]) =>
    `Not enough USDC (balance ${formatUSDC(big(balance))}, needs ${formatUSDC(big(needed))}). The demo faucet can top you up.`,
  ERC20InsufficientAllowance: () => "USDC spending approval is too low for this payment.",
  SafeERC20FailedOperation: () => "The USDC transfer failed. Please try again.",
  ReentrancyGuardReentrantCall: () => "Another action is still in progress. Please try again in a moment.",
};

const GENERIC = "Something went wrong with that action. Please try again.";

/** The plain-English message for a Solidity custom error. Also used by the Demo Mode engine. */
export function contractErrorMessage(name: string, args: readonly unknown[] = []): string {
  return (MESSAGES[name] ?? (() => GENERIC))(args);
}

/** Throw a `VaultError` for a contract error name (Demo Mode uses this to mirror on-chain rules). */
export function fail(name: string, ...args: unknown[]): never {
  throw new VaultError(contractErrorMessage(name, args), name);
}

/* -------------------------------------------------------------------------- */
/*                         Raw error -> VaultError                            */
/* -------------------------------------------------------------------------- */

const ERROR_ABI = [demoUsdcAbi, groupPoolEscrowAbi, reversibleTransferAbi, recurringAllowanceAbi].flatMap((abi) =>
  (abi as Abi).filter((item) => item.type === "error"),
) as Abi;

const HEX_PAYLOAD = /^0x[0-9a-fA-F]{8,}$/;
const HEX_IN_TEXT = /0x[0-9a-fA-F]{8,}/g;

function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 10 && current; depth++) {
    chain.push(current);
    current = (current as { cause?: unknown }).cause;
  }
  return chain;
}

function textOf(error: unknown): string {
  return causeChain(error)
    .map((entry) => {
      if (entry instanceof BaseError) return [entry.shortMessage, entry.details, entry.message].filter(Boolean).join(" ");
      if (entry instanceof Error) return entry.message;
      return typeof entry === "string" ? entry : "";
    })
    .join(" ");
}

/** Find revert data anywhere in the error (viem revert, JSON-RPC `data`, bundler message text) and decode it. */
function decodeRevert(error: unknown): { name: string; args: readonly unknown[] } | null {
  if (error instanceof BaseError) {
    const revert = error.walk((entry) => entry instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.data) {
      return { name: revert.data.errorName, args: revert.data.args ?? [] };
    }
  }

  const candidates = new Set<string>();
  for (const entry of causeChain(error)) {
    for (const key of ["data", "raw"] as const) {
      const value = (entry as Record<string, unknown>)[key];
      if (typeof value === "string" && HEX_PAYLOAD.test(value)) candidates.add(value);
    }
  }
  for (const match of textOf(error).matchAll(HEX_IN_TEXT)) candidates.add(match[0]);

  for (const data of [...candidates].slice(0, 12)) {
    try {
      const decoded = decodeErrorResult({ abi: ERROR_ABI, data: data as Hex });
      return { name: decoded.errorName, args: decoded.args ?? [] };
    } catch {
      // Not a known error payload (could be an address or tx hash) - try the next one.
    }
  }
  return null;
}

const USER_REJECTED = /user (rejected|denied|cancel)|rejected the request|request rejected|user closed|exited the (modal|flow)/i;
const SPONSORSHIP = /paymaster|sponsor|\bAA3\d\b/i;
const GAS_FUNDS = /insufficient funds|exceeds the balance of the account|\bAA21\b|prefund|gas required exceeds/i;
const NETWORK = /failed to fetch|fetch failed|network|timed? ?out|econn|http request failed|rate.?limit|\b429\b/i;

/** Convert anything thrown (viem, Privy, bundler, our own) into a `VaultError` with a friendly message. */
export function toVaultError(error: unknown): VaultError {
  if (error instanceof VaultError) return error;

  const revert = decodeRevert(error);
  if (revert) return new VaultError(contractErrorMessage(revert.name, revert.args), revert.name, { cause: error });

  const text = textOf(error);
  const rejected = causeChain(error).some((entry) => (entry as { code?: unknown }).code === 4001);

  if (rejected || USER_REJECTED.test(text)) {
    return new VaultError("Cancelled - nothing was changed.", "rejected", { cause: error });
  }
  if (SPONSORSHIP.test(text)) {
    return new VaultError(
      "Gas sponsorship isn't available right now. Check the paymaster setup in the Privy dashboard, then try again.",
      "sponsorship",
      { cause: error },
    );
  }
  if (GAS_FUNDS.test(text)) {
    return new VaultError(
      "Not enough gas to send this. Turn on gas sponsorship (a paymaster) in the Privy dashboard, or add a little Base Sepolia ETH to your wallet.",
      "gas",
      { cause: error },
    );
  }
  if (NETWORK.test(text)) {
    return new VaultError("The network is slow or unreachable. Check your connection and try again.", "network", {
      cause: error,
    });
  }
  return new VaultError(GENERIC, "unknown", { cause: error });
}
