import { NextResponse } from "next/server";
import { isDemoOnly } from "@/lib/demoMode";
import { readLimitedBody, RequestBodyError } from "@/lib/server/limitedBody";

/** Authenticated adapter: all live demo signing and ownership checks belong to FastAPI. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RPC_TIMEOUT_MS = 10_000;
const CHARGE_BODY_LIMIT = 16 * 1024;
const BODY_READ_TIMEOUT_MS = 10_000;

type ChargeResponse = { hash: string } | { error: string; code: string };

function reply(status: number, body: ChargeResponse, upstreamHeaders?: Headers) {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  const requestId = upstreamHeaders?.get("x-request-id");
  if (requestId && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    headers["X-Request-ID"] = requestId;
  }
  const retryAfter = upstreamHeaders?.get("retry-after");
  if (status === 429 && retryAfter && /^[1-9][0-9]{0,4}$/.test(retryAfter)) {
    headers["Retry-After"] = retryAfter;
  }
  return NextResponse.json(body, { status, headers });
}

export async function POST(request: Request) {
  // In a dedicated preview build, never authenticate, parse or forward a live charge.
  // The public mode is fixed at build time; changing environment variables requires a rebuild.
  if (isDemoOnly()) {
    return reply(403, { error: "Live merchant charges are disabled in this demo.", code: "demo-only" });
  }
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
    rawBody = await readLimitedBody(request, CHARGE_BODY_LIMIT, BODY_READ_TIMEOUT_MS);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return reply(error.status, { error: error.message, code: error.code });
    }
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
      return reply(upstream.status, { hash: data.hash }, upstream.headers);
    }
    if (!upstream.ok && typeof data?.error === "string" && typeof data.code === "string") {
      return reply(upstream.status, { error: data.error, code: data.code }, upstream.headers);
    }
    return reply(upstream.ok ? 502 : upstream.status, {
      error: "The demo merchant service returned an invalid response.",
      code: "merchant",
    }, upstream.headers);
  } catch {
    return reply(503, {
      error: "The demo merchant service is temporarily unavailable. Check the subscription before retrying.",
      code: "service-unavailable",
    });
  }
}
