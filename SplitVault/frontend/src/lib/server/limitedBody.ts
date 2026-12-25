/** Bound bytes and read time before buffering an incoming server request. */
export class RequestBodyError extends Error {
  constructor(
    public readonly status: 400 | 408 | 413,
    public readonly code: "bad-request" | "request-timeout" | "payload-too-large",
    message: string,
  ) {
    super(message);
  }
}

export async function readLimitedBody(
  request: Request,
  maxBytes: number,
  timeoutMs: number,
): Promise<string> {
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^[0-9]{1,20}$/.test(length)) {
      throw new RequestBodyError(400, "bad-request", "Invalid Content-Length.");
    }
    if (Number(length) > maxBytes) {
      throw new RequestBodyError(413, "payload-too-large", "Request body is too large.");
    }
  }
  if (!request.body) return "";

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    // Cancel without waiting for a potentially slow upstream producer.
    void reader.cancel().catch(() => {});
  }, timeoutMs);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) {
        throw new RequestBodyError(408, "request-timeout", "Request body was not received in time.");
      }
      if (done) return text + decoder.decode();
      if (value.byteLength > maxBytes - size) {
        void reader.cancel().catch(() => {});
        throw new RequestBodyError(413, "payload-too-large", "Request body is too large.");
      }
      size += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    if (timedOut) {
      throw new RequestBodyError(408, "request-timeout", "Request body was not received in time.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}
