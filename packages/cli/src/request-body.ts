// PRD-153: `ctx.body` reads the request body once, and the request still reads it again for
// the handler (`text()`, `formData()`, `body`). A `clone()` tees the stream, which cost the
// JSON post route most of its time; the bytes are kept instead, and a request is rebuilt
// from them only when the handler reads the body itself.

// Every member of Request that reads or exposes the body.
const BODY_METHODS = ["arrayBuffer", "blob", "bytes", "clone", "formData", "json", "text"] as const;
const BODY_GETTERS = ["body", "bodyUsed"] as const;

interface Kept {
  bytes: Uint8Array<ArrayBuffer>;
  replay: Request | undefined;
}

const kept = new WeakMap<Request, Kept>();
const DECODER = new TextDecoder();

function replayOf(request: Request): Request {
  const entry = kept.get(request);
  if (entry === undefined) throw new TypeError("The request's body was not kept.");
  entry.replay ??= new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: entry.bytes,
  });
  return entry.replay;
}

// Request.prototype with its body members read from the kept bytes; the rest (url, headers,
// method, signal) stay the native request's own.
const REPLAYING: Request = Object.create(Request.prototype);
for (const name of BODY_METHODS) {
  Object.defineProperty(REPLAYING, name, {
    value(this: Request, ...args: unknown[]): unknown {
      const replay = replayOf(this) as unknown as Record<string, (...rest: unknown[]) => unknown>;
      return replay[name]?.(...args);
    },
  });
}
for (const name of BODY_GETTERS) {
  Object.defineProperty(REPLAYING, name, {
    get(this: Request): unknown {
      return Reflect.get(replayOf(this), name);
    },
  });
}

/**
 * The request body as text, read once. Afterwards `request` reads the same bytes again from
 * the start, as a clone read beside it would have left it. Throws as `text()` throws.
 */
export async function readBodyOnce(request: Request): Promise<string> {
  const bytes = await request.bytes();
  kept.set(request, { bytes, replay: undefined });
  Object.setPrototypeOf(request, REPLAYING);
  return DECODER.decode(bytes);
}
