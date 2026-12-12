// PRD-78 FR1: request bodies over `security.bodyLimit` are refused with 413 before they are
// buffered. Applied outermost, so route handlers, RPC, middleware and pages share one cap.

/** Bun's own default for `maxRequestBodySize`. */
const BUN_DEFAULT_MAX_BODY = 128 * 1_048_576;
const DECIMAL = /^\d+$/;

function tooLarge(): Response {
  return new Response("Payload Too Large", {
    status: 413,
    // The rest of the body is never read, so the connection cannot be reused for another request.
    headers: { "Content-Type": "text/plain; charset=utf-8", Connection: "close" },
  });
}

async function readCapped(
  req: Request,
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Request | Response> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) return tooLarge();
    chunks.push(chunk);
  }
  const headers = new Headers(req.headers);
  headers.delete("transfer-encoding");
  headers.set("content-length", String(size));
  return new Request(req.url, { method: req.method, headers, body: Buffer.concat(chunks) });
}

/**
 * The request to answer, or the 413 that answers it. A plain decimal `Content-Length` over
 * the cap is refused unread; Bun reads no more than a smaller declared length. Any other
 * body (chunked, or a duplicated or malformed `Content-Length`, whose `Number()` is NaN) is
 * counted as it arrives, read only up to the cap, and the request rebuilt from those bytes.
 */
export function limitBody(
  req: Request,
  limit: number,
): Request | Response | Promise<Request | Response> {
  const declared = req.headers.get("content-length");
  if (declared === null) {
    // Bun gives a GET or HEAD no body, so a chunked one has nothing to count (PRD-153).
    const method = req.method;
    if (Object.is(method, "GET") || Object.is(method, "HEAD")) return req;
    if (!req.headers.has("transfer-encoding")) return req;
  } else if (DECIMAL.test(declared) && !req.headers.has("transfer-encoding")) {
    // With both headers present the framing is ambiguous, so the body is counted as it arrives.
    return Number(declared) > limit ? tooLarge() : req;
  }
  const body = req.body;
  if (body === null) return req;
  return readCapped(req, body, limit);
}

/**
 * True when `limitBody` would hand `req` back as it is without reading its body: no body
 * announced, or a plain declared length within the cap. Anything else is for `limitBody`.
 */
export function passesUnread(req: Request, limit: number): boolean {
  const declared = req.headers.get("content-length");
  if (declared === null) {
    const method = req.method;
    if (Object.is(method, "GET") || Object.is(method, "HEAD")) return true;
    return !req.headers.has("transfer-encoding");
  }
  return (
    DECIMAL.test(declared) && Number(declared) <= limit && !req.headers.has("transfer-encoding")
  );
}

/**
 * Bun's `maxRequestBodySize`: raised past its default when the app takes more, so the
 * config is the cap that holds. Off, it is lifted entirely.
 */
export function bunMaxRequestBodySize(limit: number | false): number {
  if (limit === false) return Number.MAX_SAFE_INTEGER;
  return Math.max(limit, BUN_DEFAULT_MAX_BODY);
}
