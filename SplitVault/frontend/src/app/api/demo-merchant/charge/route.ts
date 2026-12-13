import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, http, parseEventLogs } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

import { recurringAllowanceAbi } from "@/abi";
import { ADDRESSES, RPC_URL, sameAddress } from "@/lib/contracts";
import { toVaultError } from "@/lib/errors";

/**
 * "Simulate Merchant Charge" for live subscriptions.
 *
 * RecurringAllowance only lets the payee pull money, so a judge testing their own subscription
 * needs someone to play the merchant. This route signs that one call with a throwaway server-side
 * wallet (`DEMO_MERCHANT_PRIVATE_KEY`, never sent to the browser) and only for mandates whose
 * payee IS that wallet. The onchain contract remains the ultimate authorization authority and
 * enforces the per-period cap, the billing cycle and revocation.
 *
 * Architecture note:
 * - When `FASTAPI_INTERNAL_URL` + `INTERNAL_SERVICE_KEY` are configured, requests are forwarded
 *   to the FastAPI backend which persists rate limits, idempotency keys, and charge job locks in
 *   PostgreSQL across instances.
 * - In standalone Next.js mode (no database attached to the frontend), rate limits, idempotency
 *   records, and per-mandate concurrency locks live in single-process memory. Multi-instance
 *   deployments should use the FastAPI backend for cross-worker atomic locking.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_CALLER_IP = 12;
const RATE_MAX_CALLER_SHARED = 24;
const RATE_MAX_PER_MANDATE = 6;
const RATE_MAX_GLOBAL = 40;
const IDEMPOTENCY_TTL_MS = 5 * 60_000;
const RPC_TIMEOUT_MS = 10_000;

interface IdempotencyRecord {
  payloadHash: string;
  status: number;
  body: { hash: string } | { error: string; code: string };
  expiresAt: number;
}

const hits = new Map<string, number[]>();
const inflightMandates = new Set<string>();
const idempotencyStore = new Map<string, IdempotencyRecord>();
let merchantTxQueue: Promise<void> = Promise.resolve();

function checkRateBucket(key: string, maxHits: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
  if (recent.length >= maxHits) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 1000) {
    for (const [id, times] of hits) {
      if (times.every((at) => now - at >= RATE_WINDOW_MS)) hits.delete(id);
    }
  }
  return false;
}

function resolveCallerBucket(request: Request): string {
  // Never trust client-supplied X-Forwarded-For as an identity; only accept platform-verified
  // edge headers or explicit proxy configuration.
  const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return `ip:${vercelIp}`;
  if (process.env.TRUST_PROXY_HEADERS === "true") {
    const realIp = request.headers.get("x-real-ip")?.trim();
    if (realIp) return `ip:${realIp}`;
  }
  return "shared-demo-caller";
}

function hashPayload(mandateId: string, amount?: string): string {
  return createHash("sha256")
    .update(JSON.stringify({ mandateId, amount: amount ?? null }))
    .digest("hex");
}

function saveIdempotency(
  key: string,
  payloadHash: string,
  status: number,
  body: { hash: string } | { error: string; code: string },
) {
  const now = Date.now();
  if (idempotencyStore.size > 500) {
    for (const [k, entry] of idempotencyStore) {
      if (entry.expiresAt <= now) idempotencyStore.delete(k);
    }
  }
  idempotencyStore.set(key, { payloadHash, status, body, expiresAt: now + IDEMPOTENCY_TTL_MS });
}

function serializeMerchantTx<T>(fn: () => Promise<T>): Promise<T> {
  // Serialize writeContract calls for the shared merchant signer so concurrent charges for
  // different mandates never collide on the account nonce.
  const next = merchantTxQueue.then(fn, fn);
  merchantTxQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function reply(status: number, body: { hash: string } | { error: string; code: string }) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/;
const DIGITS = /^\d{1,30}$/;
const IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{1,128}$/;

export async function POST(request: Request) {
  const fastapiUrl = process.env.FASTAPI_INTERNAL_URL?.trim();
  const serviceKey = process.env.INTERNAL_SERVICE_KEY?.trim();

  // Thin server-side adapter mode: forward to FastAPI without changing the client contract.
  if (fastapiUrl && serviceKey) {
    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return reply(400, { error: "That request wasn't understood.", code: "bad-request" });
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Internal-Service-Key": serviceKey,
    };
    const auth = request.headers.get("authorization");
    if (auth) headers["Authorization"] = auth;
    if (process.env.TRUST_PROXY_HEADERS === "true") {
      const forwardedFor = request.headers.get("x-forwarded-for");
      if (forwardedFor) headers["X-Forwarded-For"] = forwardedFor;
    }
    const idempotencyKey = request.headers.get("idempotency-key");
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    try {
      const upstream = await fetch(`${fastapiUrl.replace(/\/+$/, "")}/api/v1/merchant/charge`, {
        method: "POST",
        headers,
        body: rawBody,
        cache: "no-store",
        signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
      });
      const data = (await upstream.json().catch(() => null)) as
        | { hash: string }
        | { error: string; code: string }
        | null;
      if (data) return reply(upstream.status, data);
      return reply(502, { error: "The demo merchant service returned an invalid response.", code: "merchant" });
    } catch {
      return reply(503, {
        error: "The demo merchant service is temporarily unavailable.",
        code: "service-unavailable",
      });
    }
  }

  const rawKey = process.env.DEMO_MERCHANT_PRIVATE_KEY?.trim();
  const recurring = ADDRESSES.recurringAllowance;
  if (!rawKey || !PRIVATE_KEY.test(rawKey) || !recurring) {
    return reply(503, {
      error: "The demo merchant isn't set up on this server, so charges can't be simulated yet.",
      code: "merchant-not-configured",
    });
  }

  // Validate optional Idempotency-Key header format.
  const rawIdempotencyKey = request.headers.get("idempotency-key")?.trim();
  if (rawIdempotencyKey !== undefined && !IDEMPOTENCY_KEY_RE.test(rawIdempotencyKey)) {
    return reply(400, { error: "Invalid Idempotency-Key header.", code: "bad-request" });
  }

  let rawInput: unknown;
  try {
    rawInput = await request.json();
  } catch {
    return reply(400, { error: "That request wasn't understood.", code: "bad-request" });
  }
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    return reply(400, { error: "That request wasn't understood.", code: "bad-request" });
  }

  const input = rawInput as { mandateId?: unknown; amount?: unknown };
  if (typeof input.mandateId !== "string" || !DIGITS.test(input.mandateId)) {
    return reply(400, { error: "Choose a subscription to charge.", code: "bad-request" });
  }
  const mandateId = BigInt(input.mandateId);
  if (mandateId === 0n) {
    return reply(400, { error: "We couldn't find that mandate.", code: "MandateNotFound" });
  }

  if (input.amount !== undefined) {
    if (typeof input.amount !== "string" || !DIGITS.test(input.amount)) {
      return reply(400, { error: "That amount isn't valid.", code: "bad-request" });
    }
    if (BigInt(input.amount) === 0n) {
      return reply(400, { error: "Enter an amount greater than $0.", code: "ZeroAmount" });
    }
  }

  const payloadHash = hashPayload(mandateId.toString(), typeof input.amount === "string" ? input.amount : undefined);
  if (rawIdempotencyKey) {
    const cached = idempotencyStore.get(rawIdempotencyKey);
    if (cached && cached.expiresAt > Date.now()) {
      if (cached.payloadHash !== payloadHash) {
        return reply(409, { error: "Idempotency-Key reused with a different request.", code: "idempotency-conflict" });
      }
      return reply(cached.status, cached.body);
    }
  }

  const callerBucket = resolveCallerBucket(request);
  const callerLimit = callerBucket.startsWith("ip:") ? RATE_MAX_CALLER_IP : RATE_MAX_CALLER_SHARED;
  const mandateKey = mandateId.toString();
  if (inflightMandates.has(mandateKey)) {
    return reply(409, {
      error: "A charge for this subscription is already in progress.",
      code: "duplicate-transaction",
    });
  }
  if (
    checkRateBucket("global", RATE_MAX_GLOBAL) ||
    checkRateBucket(`caller:${callerBucket}`, callerLimit) ||
    checkRateBucket(`mandate:${mandateKey}`, RATE_MAX_PER_MANDATE)
  ) {
    return reply(429, { error: "Too many charge attempts. Wait a minute and try again.", code: "rate-limited" });
  }
  inflightMandates.add(mandateKey);

  const account = privateKeyToAccount(rawKey as `0x${string}`);
  const transport = http(RPC_URL, { timeout: RPC_TIMEOUT_MS });
  const publicClient = createPublicClient({ chain: baseSepolia, transport });

  try {
    const mandate = await publicClient.readContract({
      address: recurring,
      abi: recurringAllowanceAbi,
      functionName: "getMandate",
      args: [mandateId],
    });
    if (!sameAddress(mandate.payee, account.address)) {
      return reply(400, {
        error: "This subscription isn't paid to the demo merchant, so it can't be charged from here.",
        code: "not-demo-merchant",
      });
    }
    if (!mandate.active) {
      return reply(400, { error: "This mandate has been revoked.", code: "MandateNotActive" });
    }

    const amount = typeof input.amount === "string" ? BigInt(input.amount) : mandate.maxAmountPerPeriod;
    if (amount > mandate.maxAmountPerPeriod) {
      return reply(400, {
        error: "That's above the mandate's limit per period.",
        code: "AmountExceedsMax",
      });
    }

    // Dry run first: a doomed charge fails with a plain-English reason and costs no gas.
    await publicClient.simulateContract({
      account,
      address: recurring,
      abi: recurringAllowanceAbi,
      functionName: "executeCharge",
      args: [mandateId, amount],
    });

    const wallet = createWalletClient({ account, chain: baseSepolia, transport });
    const hash = await serializeMerchantTx(() =>
      wallet.writeContract({
        address: recurring,
        abi: recurringAllowanceAbi,
        functionName: "executeCharge",
        args: [mandateId, amount],
      }),
    );
    const receipt = await publicClient.waitForTransactionReceipt({ hash });

    const charged = parseEventLogs({
      abi: recurringAllowanceAbi,
      eventName: "MandateCharged",
      logs: receipt.logs.filter((log) => sameAddress(log.address, recurring)),
    });
    if (receipt.status !== "success" || charged.length === 0) {
      return reply(502, {
        error: "That charge didn't go through and nothing was changed. Try again.",
        code: "not-confirmed",
      });
    }
    const successBody = { hash };
    if (rawIdempotencyKey) saveIdempotency(rawIdempotencyKey, payloadHash, 200, successBody);
    return reply(200, successBody);
  } catch (error) {
    const friendly = toVaultError(error);
    if (friendly.code === "gas") {
      return reply(503, {
        error: "The demo merchant wallet is out of Base Sepolia ETH. Fund it from a Base Sepolia faucet and try again.",
        code: "merchant-out-of-gas",
      });
    }
    if (friendly.code === "network") {
      return reply(503, { error: friendly.message, code: "network" });
    }
    const rawMsg = error instanceof Error ? error.message : String(error);
    if (/nonce too low|already known|replacement transaction/i.test(rawMsg)) {
      return reply(409, {
        error: "A charge for this subscription is already in progress.",
        code: "duplicate-transaction",
      });
    }
    // Contract rule violations (PascalCase codes) are the caller's to fix; anything else is on us.
    const callerFault = /^[A-Z]/.test(friendly.code);
    if (!callerFault) console.error("[demo-merchant] charge failed:", friendly.code);
    return reply(callerFault ? 400 : 500, { error: friendly.message, code: friendly.code });
  } finally {
    inflightMandates.delete(mandateKey);
  }
}
