import { expect, test } from "@playwright/test";
import { assertDemoOnlyConfiguration } from "../src/lib/demoMode";

test("dedicated demo build rejects accidental live config without exposing values", () => {
  const marker = "example-not-a-secret";
  const config = {
    NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY: "1",
    NEXT_PUBLIC_PRIVY_APP_ID: marker,
    FASTAPI_INTERNAL_URL: "https://example.invalid",
    INTERNAL_SERVICE_KEY: marker,
  };
  expect(() => assertDemoOnlyConfiguration(config)).toThrow(/NEXT_PUBLIC_PRIVY_APP_ID.*FASTAPI_INTERNAL_URL.*INTERNAL_SERVICE_KEY/);
  try {
    assertDemoOnlyConfiguration(config);
  } catch (error) {
    expect(String(error)).not.toContain(marker);
  }
  expect(() => assertDemoOnlyConfiguration({ NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY: "true" })).toThrow(/must be 0 or 1/);
  expect(() => assertDemoOnlyConfiguration({ NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY: "1" })).not.toThrow();
  expect(() => assertDemoOnlyConfiguration({ ...config, NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY: "0" })).not.toThrow();
});

test("production preview serves the simulation and refuses the live merchant endpoint", async ({ page, request, baseURL }) => {
  const externalRequests: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) {
      externalRequests.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Try the interactive demo" }).click();
  await expect(page.getByRole("banner").getByText("Local demo", { exact: true })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("status")).toHaveText("$0.00 USDC");
  await expect(page.getByRole("button", { name: /sign in with email/i })).toHaveCount(0);
  const response = await request.post("/api/demo-merchant/charge", {
    data: {}, maxRedirects: 0,
  });
  expect(response.status()).toBe(403);
  expect((await response.json()).code).toBe("demo-only");
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(externalRequests).toEqual([]);
});
