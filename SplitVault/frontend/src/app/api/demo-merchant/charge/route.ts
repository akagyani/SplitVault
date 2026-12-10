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
 * payee IS that wallet. The contract still enforces the per-period cap, the billing cycle and
 * revocation, so this can never take more than the payer approved.
 *
 * The merchant wallet pays its own gas: fund it with a little Base Sepolia ETH.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 12;
const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 500) {
    for (const [id, times] of hits) if (times.every((at) => now - at >= RATE_WINDOW_MS)) hits.delete(id);
  }
  return recent.length > RATE_MAX;
}

function reply(status: number, body: { hash: string } | { error: string; code: string }) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/;
const DIGITS = /^\d{1,30}$/;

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
    const forwardedFor = request.headers.get("x-forwarded-for");
    if (forwardedFor) headers["X-Forwarded-For"] = forwardedFor;
    const idempotencyKey = request.headers.get("idempotency-key");
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    try {
      const upstream = await fetch(`${fastapiUrl.replace(/\/+$/, "")}/api/v1/merchant/charge`, {
        method: "POST",
        headers,
        body: rawBody,
        cache: "no-store",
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

  const caller = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (rateLimited(caller)) {
    return reply(429, { error: "Too many charge attempts. Wait a minute and try again.", code: "rate-limited" });
  }

  let input: { mandateId?: unknown; amount?: unknown };
  try {
    input = (await request.json()) as typeof input;
  } catch {
    return reply(400, { error: "That request wasn't understood.", code: "bad-request" });
  }
  if (typeof input.mandateId !== "string" || !DIGITS.test(input.mandateId)) {
    return reply(400, { error: "Choose a subscription to charge.", code: "bad-request" });
  }
  if (input.amount !== undefined && (typeof input.amount !== "string" || !DIGITS.test(input.amount))) {
    return reply(400, { error: "That amount isn't valid.", code: "bad-request" });
  }

  const mandateId = BigInt(input.mandateId);
  const account = privateKeyToAccount(rawKey as `0x${string}`);
  const publicClient = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });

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

    const amount = typeof input.amount === "string" ? BigInt(input.amount) : mandate.maxAmountPerPeriod;

    // Dry run first: a doomed charge fails with a plain-English reason and costs no gas.
    await publicClient.simulateContract({
      account,
      address: recurring,
      abi: recurringAllowanceAbi,
      functionName: "executeCharge",
      args: [mandateId, amount],
    });

    const wallet = createWalletClient({ account, chain: baseSepolia, transport: http(RPC_URL) });
    const hash = await wallet.writeContract({
      address: recurring,
      abi: recurringAllowanceAbi,
      functionName: "executeCharge",
      args: [mandateId, amount],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });

    const charged = parseEventLogs({
      abi: recurringAllowanceAbi,
      eventName: "MandateCharged",
      logs: receipt.logs.filter((log) => sameAddress(log.address, recurring)),
    });
    if (receipt.status !== "success" || charged.length === 0) {
      return reply(502, { error: "That charge didn't go through and nothing was changed. Try again.", code: "not-confirmed" });
    }
    return reply(200, { hash });
  } catch (error) {
    const friendly = toVaultError(error);
    if (friendly.code === "gas") {
      return reply(503, {
        error: "The demo merchant wallet is out of Base Sepolia ETH. Fund it from a Base Sepolia faucet and try again.",
        code: "merchant-out-of-gas",
      });
    }
    // Contract rule violations (PascalCase codes) are the caller's to fix; anything else is on us.
    const callerFault = /^[A-Z]/.test(friendly.code);
    if (!callerFault) console.error("[demo-merchant] charge failed:", friendly.code);
    return reply(callerFault ? 400 : 500, { error: friendly.message, code: friendly.code });
  }
}
