import type { Address, Hex } from "viem";

/* -------------------------------------------------------------------------- */
/*                                   Shared                                   */
/* -------------------------------------------------------------------------- */

/**
 * - `sponsored`: smart wallet, gas paid by a Privy paymaster (user never needs ETH)
 * - `self-funded`: plain embedded wallet; needs a little Base Sepolia ETH for gas
 * - `simulated`: Demo Mode, nothing touches a network
 */
export type GasMode = "sponsored" | "self-funded" | "simulated";

export type ActionName =
  | "faucet"
  | "createPool"
  | "contribute"
  | "claimRefund"
  | "cancelPool"
  | "initiateTransfer"
  | "cancelTransfer"
  | "finalizeTransfer"
  | "confirmTransfer"
  | "createMandate"
  | "chargeMandate"
  | "simulateCharge"
  | "revokeMandate";

export interface Call {
  readonly to: Address;
  readonly data: Hex;
  readonly value?: bigint;
}

export interface TxResult<T = undefined> {
  /** Transaction hash; `null` for simulated (Demo Mode) actions. */
  hash: Hex | null;
  /** BaseScan receipt link; `null` for simulated actions. */
  explorerUrl: string | null;
  simulated: boolean;
  data: T;
}

/* -------------------------------------------------------------------------- */
/*                       Raw on-chain records (as returned)                   */
/* -------------------------------------------------------------------------- */

export interface RawPool {
  id: bigint;
  creator: Address;
  vendor: Address;
  title: string;
  targetAmount: bigint;
  totalDeposited: bigint;
  deadline: bigint;
  expectedParticipants: bigint;
  participantCount: bigint;
  settled: boolean;
  cancelled: boolean;
}

export interface RawTransfer {
  id: bigint;
  sender: Address;
  recipient: Address;
  amount: bigint;
  note: string;
  createdAt: bigint;
  unlockTime: bigint;
  /** 0 = Pending, 1 = Finalized, 2 = Cancelled */
  status: number;
}

export interface RawMandate {
  id: bigint;
  payer: Address;
  payee: Address;
  label: string;
  maxAmountPerPeriod: bigint;
  periodSeconds: bigint;
  lastChargedAt: bigint;
  totalCharged: bigint;
  active: boolean;
}

/* -------------------------------------------------------------------------- */
/*                     UI-ready views (derived, never raw hex)                */
/* -------------------------------------------------------------------------- */

export type PoolStatus = "open" | "funded" | "cancelled" | "expired";

export interface PoolView {
  id: bigint;
  creator: Address;
  vendor: Address;
  title: string;
  targetAmount: bigint;
  totalDeposited: bigint;
  /** Unix seconds. */
  deadline: number;
  expectedParticipants: number;
  participantCount: number;
  status: PoolStatus;
  /** 0-100, capped. */
  progressPct: number;
  /** What the connected user currently has in this pool (0 after a refund). */
  myContribution: bigint;
  isCreator: boolean;
  canContribute: boolean;
  canRefund: boolean;
  canCancel: boolean;
}

export type TransferStatus = "pending" | "finalized" | "cancelled";
export type TransferRole = "sender" | "recipient";

export interface TransferView {
  id: bigint;
  sender: Address;
  recipient: Address;
  amount: bigint;
  note: string;
  createdAt: number;
  unlockTime: number;
  status: TransferStatus;
  role: TransferRole;
  /** Seconds until the undo window closes (0 when closed). */
  secondsLeft: number;
  /** Sender, still inside the undo window. */
  canCancel: boolean;
  /** Sender, still inside the undo window: release early. */
  canConfirmNow: boolean;
  /** Window elapsed: anyone may release the funds to the recipient. */
  canFinalize: boolean;
}

export type MandateRole = "payer" | "payee";

export interface MandateView {
  id: bigint;
  payer: Address;
  payee: Address;
  label: string;
  maxAmountPerPeriod: bigint;
  periodSeconds: number;
  /** Unix seconds; 0 = never charged. */
  lastChargedAt: number;
  totalCharged: bigint;
  active: boolean;
  role: MandateRole;
  /** Unix seconds of the earliest next charge; 0 = chargeable now. */
  nextChargeAt: number;
  /** Connected user is the payee, mandate is active and the period has elapsed. */
  canCharge: boolean;
  /** Connected user is the payer and the mandate is active. */
  canRevoke: boolean;
}

/* -------------------------------------------------------------------------- */
/*                                  Inputs                                    */
/* -------------------------------------------------------------------------- */

export interface CreatePoolInput {
  title: string;
  vendor: Address;
  targetAmount: bigint;
  expectedParticipants: number;
  durationSeconds: number;
}

export interface InitiateTransferInput {
  recipient: Address;
  amount: bigint;
  /** Clamped on-chain to 60 s - 24 h. Default 600 (10 min). */
  undoWindowSeconds?: number;
  note?: string;
}

export interface CreateMandateInput {
  payee: Address;
  label: string;
  maxAmountPerPeriod: bigint;
  periodSeconds: number;
  /**
   * How many periods' worth of USDC to pre-approve. The ERC-20 allowance granted is bounded to
   * `maxAmountPerPeriod * periodsToCover` (added to any existing allowance). Default 12.
   */
  periodsToCover?: number;
}

/* -------------------------------------------------------------------------- */
/*                 Backend contract (on-chain client or demo engine)          */
/* -------------------------------------------------------------------------- */

/** Everything the UI can do for one signed-in user. Implemented by `VaultClient` and `DemoEngine`. */
export interface VaultBackend {
  readonly address: Address;
  readonly gasMode: GasMode;

  getBalance(): Promise<bigint>;
  /** Unix seconds when the faucet can next be claimed; 0 = available now. */
  getFaucetAvailableAt(): Promise<number>;
  claimFaucet(): Promise<TxResult>;

  createPool(input: CreatePoolInput): Promise<TxResult<{ poolId: bigint }>>;
  contributeToPool(poolId: bigint, amount: bigint): Promise<TxResult>;
  claimPoolRefund(poolId: bigint): Promise<TxResult>;
  cancelPool(poolId: bigint): Promise<TxResult>;
  fetchPools(): Promise<PoolView[]>;

  initiateTransfer(input: InitiateTransferInput): Promise<TxResult<{ transferId: bigint }>>;
  cancelTransfer(transferId: bigint): Promise<TxResult>;
  finalizeTransfer(transferId: bigint): Promise<TxResult>;
  confirmTransferNow(transferId: bigint): Promise<TxResult>;
  fetchTransfers(): Promise<TransferView[]>;

  createMandate(input: CreateMandateInput): Promise<TxResult<{ mandateId: bigint }>>;
  chargeMandate(mandateId: bigint, amount: bigint): Promise<TxResult>;
  /**
   * Demo helper: pull one payment from the user's own subscription, as the merchant would.
   * If the user is the payee this is a normal charge; otherwise the demo merchant makes it
   * (simulated in Demo Mode, a small server route in live mode).
   */
  simulateMerchantCharge(mandateId: bigint, amount: bigint): Promise<TxResult>;
  revokeMandate(mandateId: bigint): Promise<TxResult>;
  fetchMandates(): Promise<MandateView[]>;
}

/* -------------------------------------------------------------------------- */
/*                         Public hook surface                                */
/* -------------------------------------------------------------------------- */

export interface VaultSession {
  mode: "live" | "demo";
  /** Auth system initialised (safe to render sign-in vs. signed-in UI). */
  ready: boolean;
  authenticated: boolean;
  /** Signed in but the wallet is still being created / connected. */
  settingUp: boolean;
  /** The address that holds USDC and signs actions (smart wallet when gasless). `null` until ready. */
  userAddress: Address | null;
  /** Email of the signed-in user, for friendly display instead of an address. */
  displayName: string | null;
  login: () => void;
  logout: () => Promise<void>;
  gasMode: GasMode;
  /** Short, user-facing banner text (demo mode, or gas sponsorship not configured); `null` when all good. */
  notice: string | null;
  /** Demo Mode only: jump the simulated clock forward to preview deadlines, refunds and undo windows. */
  demoFastForward?: (seconds: number) => void;
  /** Seconds to add to the real clock to get "now" (always 0 in live mode; grows with demo fast-forwards). */
  clockOffset: number;
}

export interface VaultController {
  usdcBalance: bigint;
  /** Never treat the placeholder balance as a verified zero. */
  balanceStatus: "loading" | "ready" | "stale" | "unavailable";
  /** Whether an initial or subsequent balance request is in flight. */
  balanceRefreshing: boolean;
  /** Unix seconds when the faucet can next be claimed, or `null` if unknown / not signed in. */
  faucetAvailableAt: number | null;
  /** Name of the action currently in flight, if any. */
  busy: ActionName | null;
  /** Increments after every successful write - use it as an effect dependency to re-fetch lists. */
  activityVersion: number;
  refreshBalance: () => Promise<void>;
  claimDemoFaucet: () => Promise<TxResult>;

  createPool: (input: CreatePoolInput) => Promise<TxResult<{ poolId: bigint }>>;
  /** Handles the ERC-20 approval and the contribution as one flow. */
  contributeToPool: (poolId: bigint, amount: bigint) => Promise<TxResult>;
  claimPoolRefund: (poolId: bigint) => Promise<TxResult>;
  cancelPool: (poolId: bigint) => Promise<TxResult>;
  fetchPools: () => Promise<PoolView[]>;

  /** Handles the ERC-20 approval and the transfer as one flow. */
  initiateReversibleTransfer: (input: InitiateTransferInput) => Promise<TxResult<{ transferId: bigint }>>;
  cancelReversibleTransfer: (transferId: bigint) => Promise<TxResult>;
  finalizeReversibleTransfer: (transferId: bigint) => Promise<TxResult>;
  confirmTransferImmediate: (transferId: bigint) => Promise<TxResult>;
  fetchTransfers: () => Promise<TransferView[]>;

  /** Grants a bounded ERC-20 allowance and creates the mandate as one flow. */
  createRecurringMandate: (input: CreateMandateInput) => Promise<TxResult<{ mandateId: bigint }>>;
  /** Payee-only: pull one period's payment (for demoing a merchant / club charge). */
  executeMandateCharge: (mandateId: bigint, amount: bigint) => Promise<TxResult>;
  /** Pull one payment from one of the user's own subscriptions, as the merchant would (for demos). */
  simulateMerchantCharge: (mandateId: bigint, amount: bigint) => Promise<TxResult>;
  revokeRecurringMandate: (mandateId: bigint) => Promise<TxResult>;
  fetchMandates: () => Promise<MandateView[]>;
}

export type SplitVaultApi = VaultSession & VaultController;
