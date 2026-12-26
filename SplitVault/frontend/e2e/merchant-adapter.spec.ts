import { expect, test } from "@playwright/test";
import { POST } from "../src/app/api/demo-merchant/charge/route";
import { readLimitedBody } from "../src/lib/server/limitedBody";

const ENDPOINT = "http://localhost/api/demo-merchant/charge";
const REQUEST_ID = "1fec99a7-5f9e-4da1-8cea-ff3e78b3116f";
const AUTH = { Authorization: "Bearer test-only-token" };

async function withUpstream(
  mock: typeof fetch,
  run: () => Promise<void>,
  demoOnly = false,
) {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.FASTAPI_INTERNAL_URL;
  const originalKey = process.env.INTERNAL_SERVICE_KEY;
  const originalMode = process.env.NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY;
  process.env.NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY = demoOnly ? "1" : "0";
  process.env.FASTAPI_INTERNAL_URL = "http://127.0.0.1:1";
  process.env.INTERNAL_SERVICE_KEY = "test-only-service-key";
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    if (originalMode === undefined) delete process.env.NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY;
    else process.env.NEXT_PUBLIC_SPLITVAULT_DEMO_ONLY = originalMode;
    if (originalUrl === undefined) delete process.env.FASTAPI_INTERNAL_URL;
    else process.env.FASTAPI_INTERNAL_URL = originalUrl;
    if (originalKey === undefined) delete process.env.INTERNAL_SERVICE_KEY;
    else process.env.INTERNAL_SERVICE_KEY = originalKey;
  }
}

function streamedRequest(body: ReadableStream<Uint8Array>) {
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: AUTH,
    body,
    duplex: "half",
  };
  return new Request(ENDPOINT, init);
}

test("merchant adapter rejects declared and streamed oversized bodies before forwarding", async () => {
  let calls = 0;
  await withUpstream(async () => {
    calls++;
    throw new Error("Upstream must not be called");
  }, async () => {
    const declared = await POST(new Request(ENDPOINT, {
      method: "POST", headers: { ...AUTH, "Content-Length": "17000" }, body: "x",
    }));
    expect(declared.status).toBe(413);
    expect((await declared.json()).code).toBe("payload-too-large");

    let chunks = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunks++ < 3) controller.enqueue(new Uint8Array(6000));
        else controller.close();
      },
    });
    const streamed = await POST(streamedRequest(stream));
    expect(streamed.status).toBe(413);
    expect((await streamed.json()).code).toBe("payload-too-large");
    expect(calls).toBe(0);
  });
});

test("merchant adapter forwards a valid request once and preserves 429 retry metadata", async () => {
  let calls = 0;
  const payload = JSON.stringify({ mandateId: "1", amount: "2" });
  await withUpstream(async (_input, init) => {
    calls++;
    expect(init?.body).toBe(payload);
    const headers = new Headers(init?.headers);
    expect(headers.get("idempotency-key")).toBe("test-attempt");
    return Response.json({ error: "Wait and try again.", code: "rate-limited" }, {
      status: 429, headers: { "Retry-After": "20", "X-Request-ID": REQUEST_ID },
    });
  }, async () => {
    const response = await POST(new Request(ENDPOINT, {
      method: "POST", headers: { ...AUTH, "Idempotency-Key": "test-attempt" }, body: payload,
    }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("20");
    expect(response.headers.get("x-request-id")).toBe(REQUEST_ID);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).code).toBe("rate-limited");
    expect(calls).toBe(1);
  });
});

test("merchant adapter does not propagate invalid metadata from upstream", async () => {
  await withUpstream(async () => Response.json(
    { error: "Wait.", code: "rate-limited" },
    { status: 429, headers: { "Retry-After": "not-a-delay", "X-Request-ID": "not-a-uuid" } },
  ), async () => {
    const response = await POST(new Request(ENDPOINT, { method: "POST", headers: AUTH, body: "{}" }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBeNull();
    expect(response.headers.get("x-request-id")).toBeNull();
  });
});

test("bounded body reader times out on a stalled stream", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([123]));
      // Intentionally never close: the body reader must cancel it.
    },
  });
  await expect(readLimitedBody(streamedRequest(stream), 1024, 20)).rejects.toMatchObject({
    status: 408, code: "request-timeout",
  });
});

test("demo-only merchant route rejects before body handling or upstream calls", async () => {
  let calls = 0;
  await withUpstream(async () => {
    calls++;
    throw new Error("Upstream must not be called in demo-only mode");
  }, async () => {
    const response = await POST(new Request(ENDPOINT, {
      method: "POST", headers: { ...AUTH, "Content-Length": "17000" }, body: "x",
    }));
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("demo-only");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(calls).toBe(0);
  }, true);
});
