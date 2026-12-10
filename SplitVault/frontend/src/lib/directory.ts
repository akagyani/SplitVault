import { getAddress, isAddress, type Address } from "viem";

import { sameAddress, shortenAddress } from "./contracts";

/**
 * Made-up people and businesses used by Demo Mode, and by the "Use Demo Vendor" / "Demo Friend" /
 * "Use Demo Merchant" quick-fill buttons in both modes. Shared by the simulated engine and the UI so
 * a known address always shows as a name instead of hex.
 */

function demoAddress(tag: string): Address {
  return `0x${tag.padStart(40, "0")}`;
}

export const DEMO_USER = demoAddress("de30");
export const DEMO_ALICE = demoAddress("a11ce");
export const DEMO_BOB = demoAddress("b0b");
export const DEMO_DIA = demoAddress("d1a");
export const DEMO_RESTAURANT = demoAddress("7ab1e");
export const DEMO_CAFE = demoAddress("c0ffee");
export const DEMO_GYM = demoAddress("f17");

/** "Use Demo Vendor": a restaurant that receives a pool's payout. */
export const DEMO_VENDOR = DEMO_RESTAURANT;
/** "Demo Friend": someone to send money to. */
export const DEMO_FRIEND = DEMO_BOB;

/**
 * A ready-made second wallet for judges and testers, offered by the "Judge quick-test helper".
 * It is the well-known Anvil/Hardhat test account #1, so its key is public: use it with demo
 * dollars only and never send it anything of real value.
 */
export const JUDGE_TEST_ADDRESS: Address = getAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

/**
 * The wallet that plays the merchant when "Simulate Merchant Charge" is pressed on a live
 * subscription. Set `NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS` (and the server-only
 * `DEMO_MERCHANT_PRIVATE_KEY`) to turn it on; `undefined` until then.
 */
function readMerchant(raw: string | undefined): Address | undefined {
  const value = raw?.trim();
  return value && isAddress(value, { strict: false }) ? getAddress(value) : undefined;
}

export const DEMO_MERCHANT_ADDRESS: Address | undefined = readMerchant(process.env.NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS);

/** "Use Demo Merchant": the configured merchant wallet, or the demo gym when none is configured. */
export const DEMO_MERCHANT: Address = DEMO_MERCHANT_ADDRESS ?? DEMO_GYM;

const NAMES: Readonly<Record<string, string>> = {
  [DEMO_USER]: "You",
  [DEMO_ALICE]: "Alice",
  [DEMO_BOB]: "Bob",
  [DEMO_DIA]: "Dia",
  [DEMO_RESTAURANT]: "Spice Table Restaurant",
  [DEMO_CAFE]: "Corner Cafe",
  [DEMO_GYM]: "FitClub Gym",
  [JUDGE_TEST_ADDRESS.toLowerCase()]: "Judge test wallet",
  ...(DEMO_MERCHANT_ADDRESS ? { [DEMO_MERCHANT_ADDRESS.toLowerCase()]: "Demo Merchant" } : {}),
};

/** Friendly names for the made-up addresses (kept for the Demo Mode engine). */
export const DEMO_DIRECTORY: Readonly<Record<string, string>> = NAMES;

/** A name for a known address, or `null`. */
export function knownName(address: string | null | undefined): string | null {
  return address ? (NAMES[address.toLowerCase()] ?? null) : null;
}

/** "You" for the signed-in user, a friendly name for known addresses, otherwise a shortened address. */
export function labelFor(address: string | null | undefined, me: string | null | undefined): string {
  if (!address) return "Unknown";
  if (sameAddress(address, me)) return "You";
  return knownName(address) ?? shortenAddress(address);
}
