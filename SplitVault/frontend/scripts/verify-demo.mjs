// Read-only preview verification except for an intentionally unauthenticated, empty
// POST to the merchant adapter. Run against your own isolated demo URL only.
const input = process.argv[2];
let origin;
try {
  const url = new URL(input);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) {
    throw new Error("Only a bare HTTPS origin or loopback HTTP origin is accepted.");
  }
  origin = url.origin;
} catch {
  console.error("Usage: node scripts/verify-demo.mjs <https-preview-origin-or-http-loopback-origin>");
  process.exit(1);
}

const options = { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) };
let stage = "simulation entry point";
try {
  const page = await fetch(new URL("/", origin), options);
  if (page.status !== 200 || !(await page.text()).includes("Try the interactive demo")) {
    throw new Error("Frontend did not return the expected simulation entry point.");
  }
  stage = "merchant adapter";
  const merchant = await fetch(new URL("/api/demo-merchant/charge", origin), {
    ...options,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(10_000),
  });
  const result = await merchant.json();
  if (merchant.status !== 403 || result?.code !== "demo-only" ||
      !merchant.headers.get("cache-control")?.includes("no-store")) {
    throw new Error("Merchant adapter was not explicitly disabled by a demo-only build.");
  }
  console.log("PASS: simulation entry point and disabled merchant adapter.");
  console.log("Browser walkthrough and hosted access checks are still required.");
} catch (error) {
  console.error("FAIL: preview verification did not pass at " + stage + ".", error instanceof Error ? error.name : "");
  process.exitCode = 1;
}
