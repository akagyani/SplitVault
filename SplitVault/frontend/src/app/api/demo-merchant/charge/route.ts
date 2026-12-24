import { NextResponse } from "next/server";

/** Authenticated adapter: all live demo signing and ownership checks belong to FastAPI. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC_TIMEOUT_MS = 10_000;

type ChargeResponse = { hash: string } | { error: string; code: string };

function reply(status: number, body: ChargeResponse) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = request.headers.get("authorization");
  if (!auth || !/^Bearer\s+\S+$/i.test(auth)) {
    return reply(401, { error: "Sign in to continue.", code: "unauthorized" });
  }

  const fastapiUrl = process.env.FASTAPI_INTERNAL_URL?.trim();
  const serviceKey = process.env.INTERNAL_SERVICE_KEY?.trim();
  if (!fastapiUrl || !serviceKey) {
    return reply(503, {
      error: "The demo merchant service is not configured.",
      code: "merchant-not-configured",
    });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return reply(400, { error: "That request wasn't understood.", code: "bad-request" });
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: auth,
    "X-Internal-Service-Key": serviceKey,
  };
  const idempotencyKey = request.headers.get("idempotency-key");
  if (idempotencyKey !== null) headers["Idempotency-Key"] = idempotencyKey;

  try {
    const upstream = await fetch(`${fastapiUrl.replace(/\/+$/, "")}/api/v1/merchant/charge`, {
      method: "POST",
      headers,
      body: rawBody,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
    });

    const data = (await upstream.json().catch(() => null)) as
      | { hash?: unknown; error?: unknown; code?: unknown }
      | null;
    if (upstream.ok && typeof data?.hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(data.hash)) {
      return reply(upstream.status, { hash: data.hash });
    }
    if (!upstream.ok && typeof data?.error === "string" && typeof data.code === "string") {
      return reply(upstream.status, { error: data.error, code: data.code });
    }
    return reply(upstream.ok ? 502 : upstream.status, {
      error: "The demo merchant service returned an invalid response.",
      code: "merchant",
    });
  } catch {
    return reply(503, {
      error: "The demo merchant service is temporarily unavailable. Check the subscription before retrying.",
      code: "service-unavailable",
    });
  }
}
