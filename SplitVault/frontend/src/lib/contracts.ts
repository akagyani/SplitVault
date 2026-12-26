import { getAddress, isAddress, type Address, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import { isDemoOnly } from "./demoMode";

export { baseSepolia };
export { demoUsdcAbi, groupPoolEscrowAbi, recurringAllowanceAbi, reversibleTransferAbi } from "../abi";

/* -------------------------------------------------------------------------- */
/*                                   Network                                  */
/* -------------------------------------------------------------------------- */

export const CHAIN = baseSepolia;
/** 84532 */
export const CHAIN_ID = baseSepolia.id;
export const BASESCAN_URL = "https://sepolia.basescan.org";

export const USDC_DECIMALS = 6;
export const USDC_UNIT = 1_000_000n;

export const RPC_URL = process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL?.trim() || "https://sepolia.base.org";

/* -------------------------------------------------------------------------- */
/*                         Environment-driven addresses                       */
/* -------------------------------------------------------------------------- */

// NOTE: Next.js only inlines `process.env.NEXT_PUBLIC_*` when it is written as a literal
// property access, so each variable is read explicitly below (no dynamic lookups).

export const PRIVY_APP_ID: string | undefined = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim() || undefined;

function readAddress(raw: string | undefined): Address | undefined {
  const value = raw?.trim();
  return value && isAddress(value, { strict: false }) ? getAddress(value) : undefined;
}

export interface ContractAddresses {
  usdc: Address;
  groupPool: Address;
  reversibleTransfer: Address;
  recurringAllowance: Address;
}

/** Each address is `undefined` until its env var holds a valid 0x address. */
export const ADDRESSES: { [K in keyof ContractAddresses]: Address | undefined } = {
  usdc: readAddress(process.env.NEXT_PUBLIC_DEMO_USDC_ADDRESS),
  groupPool: readAddress(process.env.NEXT_PUBLIC_GROUP_POOL_ADDRESS),
  reversibleTransfer: readAddress(process.env.NEXT_PUBLIC_REVERSIBLE_TRANSFER_ADDRESS),
  recurringAllowance: readAddress(process.env.NEXT_PUBLIC_RECURRING_ALLOWANCE_ADDRESS),
};

/** All four addresses, or `null` if any is missing (the app then runs in Demo Mode). */
export const CONTRACTS: ContractAddresses | null =
  ADDRESSES.usdc && ADDRESSES.groupPool && ADDRESSES.reversibleTransfer && ADDRESSES.recurringAllowance
    ? {
        usdc: ADDRESSES.usdc,
        groupPool: ADDRESSES.groupPool,
        reversibleTransfer: ADDRESSES.reversibleTransfer,
        recurringAllowance: ADDRESSES.recurringAllowance,
      }
    : null;

/** Names of the env vars that are still unset or invalid. */
export const MISSING_CONFIG: string[] = [
  ...(PRIVY_APP_ID ? [] : ["NEXT_PUBLIC_PRIVY_APP_ID"]),
  ...(ADDRESSES.usdc ? [] : ["NEXT_PUBLIC_DEMO_USDC_ADDRESS"]),
  ...(ADDRESSES.groupPool ? [] : ["NEXT_PUBLIC_GROUP_POOL_ADDRESS"]),
  ...(ADDRESSES.reversibleTransfer ? [] : ["NEXT_PUBLIC_REVERSIBLE_TRANSFER_ADDRESS"]),
  ...(ADDRESSES.recurringAllowance ? [] : ["NEXT_PUBLIC_RECURRING_ALLOWANCE_ADDRESS"]),
];

export const IS_PRIVY_CONFIGURED = Boolean(PRIVY_APP_ID);
/** True for a dedicated simulation build or when live configuration is incomplete. */
export const IS_DEMO_MODE = isDemoOnly() || !PRIVY_APP_ID || CONTRACTS === null;

/* -------------------------------------------------------------------------- */
/*                              Money formatting                              */
/* -------------------------------------------------------------------------- */

export interface FormatUSDCOptions {
  /** Show up to 6 decimals (trailing zeros trimmed to a minimum of 2). Default: exactly 2. */
  precise?: boolean;
}

/**
 * `12_500_000n` -> `"$12.50"`.
 *
 * Display is truncated, never rounded up, so the UI can't claim more than the user has.
 * Non-zero amounts below one cent show as `"<$0.01"`.
 */
export function formatUSDC(amount: bigint, options: FormatUSDCOptions = {}): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const whole = abs / USDC_UNIT;
  const fraction = (abs % USDC_UNIT).toString().padStart(USDC_DECIMALS, "0");

  let decimals: string;
  if (options.precise) {
    decimals = fraction.replace(/0+$/, "");
    if (decimals.length < 2) decimals = decimals.padEnd(2, "0");
  } else {
    decimals = fraction.slice(0, 2);
    if (abs > 0n && whole === 0n && decimals === "00") return `${negative ? "-" : ""}<$0.01`;
  }

  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${grouped}.${decimals}`;
}

/**
 * `"12.50"` / `"$1,000"` / `".5"` -> USDC base units (6 decimals).
 * Throws an `Error` with a user-readable message on bad input.
 */
export function parseUSDC(input: string): bigint {
  const cleaned = input
    .trim()
    .replace(/^\$/, "")
    .replace(/usdc$/i, "")
    .replace(/[,\s_]/g, "");

  if (!/^(\d+\.?\d*|\.\d+)$/.test(cleaned)) throw new Error("Enter a valid amount, like 12.50");

  const [whole = "", fraction = ""] = cleaned.split(".");
  if (fraction.length > USDC_DECIMALS) throw new Error(`USDC supports up to ${USDC_DECIMALS} decimal places.`);

  return BigInt(whole || "0") * USDC_UNIT + BigInt(fraction.padEnd(USDC_DECIMALS, "0"));
}

/** Like {@link parseUSDC} but returns `null` instead of throwing - handy for live form validation. */
export function tryParseUSDC(input: string): bigint | null {
  try {
    return parseUSDC(input);
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/*                         Addresses, links and time                          */
/* -------------------------------------------------------------------------- */

/** `0x1234abcd...ef56` -> `0x1234...ef56` */
export function shortenAddress(address: string | null | undefined, chars = 4): string {
  if (!address) return "";
  if (address.length <= 2 + chars * 2 + 1) return address;
  return `${address.slice(0, 2 + chars)}…${address.slice(-chars)}`;
}

export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

/** BaseScan (Base Sepolia) transaction link. */
export function txUrl(hash: Hex | string): string {
  return `${BASESCAN_URL}/tx/${hash}`;
}

/** BaseScan (Base Sepolia) address link. */
export function addressUrl(address: Address | string): string {
  return `${BASESCAN_URL}/address/${address}`;
}

/** BaseScan (Base Sepolia) token page link. */
export function tokenUrl(address: Address | string): string {
  return `${BASESCAN_URL}/token/${address}`;
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** `600` -> `"10 min"`, `7500` -> `"2 h 5 min"`, `172800` -> `"2 d"` */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

/** Human countdown to a unix timestamp; `"now"` once it has passed. */
export function formatTimeLeft(untilSeconds: number, now: number = nowSeconds()): string {
  const remaining = untilSeconds - now;
  return remaining <= 0 ? "now" : formatDuration(remaining);
}
