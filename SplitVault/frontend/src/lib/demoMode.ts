/** Public, build-time flag; Next.js inlines the literal access into the browser/server build. */
export function isDemoOnly(): boolean {
  return process.env.NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY === "1";
}

// Explicit allow-no-live-configuration contract for a dedicated simulation build.
// Keep this list aligned with frontend/.env.example; error messages contain names, not values.
const LIVE_CONFIGURATION = [
  "NEXT_PUBLIC_PRIVY_APP_ID",
  "NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL",
  "NEXT_PUBLIC_DEMO_USDC_ADDRESS",
  "NEXT_PUBLIC_GROUP_POOL_ADDRESS",
  "NEXT_PUBLIC_REVERSIBLE_TRANSFER_ADDRESS",
  "NEXT_PUBLIC_RECURRING_ALLOWANCE_ADDRESS",
  "NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS",
  "FASTAPI_INTERNAL_URL",
  "INTERNAL_SERVICE_KEY",
  "DEMO_MERCHANT_PRIVATE_KEY",
] as const;

export function assertDemoOnlyConfiguration(env: Readonly<Record<string, string | undefined>>): void {
  const flag = env.NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY;
  if (flag !== undefined && flag !== "" && flag !== "0" && flag !== "1") {
    throw new Error("NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY must be 0 or 1 when set.");
  }
  if (flag !== "1") return;
  const configured = LIVE_CONFIGURATION.filter((name) => Boolean(env[name]?.trim()));
  if (configured.length > 0) {
    throw new Error(
      "Demo-only build refuses live configuration. Remove these variables: " + configured.join(", "),
    );
  }
}
