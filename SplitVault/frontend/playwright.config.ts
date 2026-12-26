import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://127.0.0.1:3100";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 2,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Test the production bundle. Never reuse a potentially live-configured server.
    command: "npm run build && npm run start -- --hostname 127.0.0.1 --port 3100",
    url: baseURL,
    reuseExistingServer: false,
    timeout: 360_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY: "1",
      // Explicit empty values override any developer-local .env configuration at build time.
      NEXT_PUBLIC_PRIVY_APP_ID: "",
      NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL: "",
      NEXT_PUBLIC_DEMO_USDC_ADDRESS: "",
      NEXT_PUBLIC_GROUP_POOL_ADDRESS: "",
      NEXT_PUBLIC_REVERSIBLE_TRANSFER_ADDRESS: "",
      NEXT_PUBLIC_RECURRING_ALLOWANCE_ADDRESS: "",
      NEXT_PUBLIC_DEMO_MERCHANT_ADDRESS: "",
      FASTAPI_INTERNAL_URL: "",
      INTERNAL_SERVICE_KEY: "",
      DEMO_MERCHANT_PRIVATE_KEY: "",
    },
  },
});
