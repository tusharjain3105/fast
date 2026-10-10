// Full request and response details for Studio's Requests view (PRD-65).
//
// Everything a developer wants to see in dev: every header with its value, the
// cookies, and both bodies. Kept apart from traces on purpose: traces hold no
// values, because the planned Claude Code bridge reads them. Details live in
// memory in a dev server with Studio on, and nowhere else.
//
// Captured from clones after the response has been returned, so it never
// delays or changes what the app sends. Bodies are capped in size and in time,
// which cuts off a stream that never ends.

import { RPC_PATH } from "../../../core/src/rpc/endpoint";

export interface CapturedBody {
  /** Null for a binary body. */
  text: string | null;
  bytes: number;
  truncated: boolean;
  contentType: string | null;
  binary: boolean;
}

export interface RequestDetails {
  request: {
    method: string;
    url: string;
    headers: [string, string][];
    cookies: [string, string][];
    body: CapturedBody | null;
  };
  response: {
    status: number;
    headers: [string, string][];
    body: CapturedBody | null;
  };
  /** A server function call, decoded from the rpc codec. */
  rpc?: { args?: unknown[]; value?: unknown; error?: string };
}

export interface DetailsStore {
  set: (id: string, details: RequestDetails) => void;
  get: (id: string) => RequestDetails | undefined;
}

const CAP = 256 * 1024;
const TIMEOUT_MS = 2000;
const TEXT_TYPE =
  /^(text\/|application\/(json|xml|javascript|x-www-form-urlencoded|[\w.+-]+\+(json|xml)))/i;

export function createDetailsStore(capacity = 200): DetailsStore {
  const entries = new Map<string, RequestDetails>();
  return {
    set(id, details) {
      entries.set(id, details);
      // A Map iterates in insertion order, so the first key is the oldest.
      while (entries.size > capacity) entries.delete(entries.keys().next().value as string);
    },
    get: (id) => entries.get(id),
  };
}

function isText(contentType: string | null): boolean {
  return contentType === null || contentType === "" || TEXT_TYPE.test(contentType);
}

export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  options: { contentType: string | null; cap?: number; timeoutMs?: number },
): Promise<CapturedBody> {
  const cap = options.cap ?? CAP;
  const binary = !isText(options.contentType);
  const result: CapturedBody = {
    text: binary ? null : "",
    bytes: 0,
    truncated: false,
    contentType: options.contentType,
    binary,
  };
  if (body === null) return result;

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  const deadline = Date.now() + (options.timeoutMs ?? TIMEOUT_MS);
  try {
    while (result.bytes < cap) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        result.truncated = true;
        break;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const next = await Promise.race([
        reader.read(),
        new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), remaining);
        }),
      ]);
      clearTimeout(timer);
      if (next === "timeout") {
        result.truncated = true;
        break;
      }
      if (next.done) break;
      const room = cap - result.bytes;
      if (next.value.byteLength > room) {
        chunks.push(next.value.subarray(0, room));
        result.bytes += room;
        result.truncated = true;
        break;
      }
      chunks.push(next.value);
      result.bytes += next.value.byteLength;
    }
    if (result.bytes >= cap && !result.truncated) {
      // At the cap exactly: only more data would make it truncated.
      const more = await Promise.race([reader.read(), Bun.sleep(10).then(() => null)]);
      if (more !== null && !more.done) result.truncated = true;
    }
  } finally {
    // Stops a tee'd stream's branch from buffering what the client reads.
    await reader.cancel().catch(() => undefined);
  }
  if (!binary) result.text = new TextDecoder().decode(Buffer.concat(chunks));
  return result;
}

function cookiesOf(header: string | null): [string, string][] {
  if (header === null) return [];
  return header
    .split(";")
    .map((pair): [string, string] => {
      const at = pair.indexOf("=");
      return at === -1 ? [pair.trim(), ""] : [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
    })
    .filter(([name]) => name !== "");
}

// The decoded value, as JSON would show it: Dates as ISO strings, Sets as arrays.
function plain(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, v: unknown) =>
      v instanceof Set ? [...v] : v instanceof Map ? Object.fromEntries(v) : v,
    ) ?? "null",
  );
}

function decodeRpc(
  requestText: string | null,
  responseText: string | null,
  decode: (value: unknown) => unknown,
): RequestDetails["rpc"] {
  const out: NonNullable<RequestDetails["rpc"]> = {};
  try {
    const sent = JSON.parse(requestText ?? "") as { args?: unknown[] };
    if (Array.isArray(sent.args)) out.args = sent.args.map((a) => plain(decode(a)));
  } catch {
    // A malformed call; the raw body shows what was sent.
  }
  try {
    const got = JSON.parse(responseText ?? "") as { ok?: boolean; value?: unknown; error?: string };
    if (got.ok === true) out.value = plain(decode(got.value));
    else if (typeof got.error === "string") out.error = got.error;
  } catch {
    // Not the endpoint's JSON; the raw body shows what came back.
  }
  return out;
}

/** Reads `req` and `res`, which must be clones the app is not using. */
export async function captureDetails(
  req: Request,
  res: Response,
  deps: { decode: (value: unknown) => unknown },
): Promise<RequestDetails> {
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const [requestBody, responseBody] = await Promise.all([
    hasBody ? readCapped(req.body, { contentType: req.headers.get("content-type") }) : null,
    readCapped(res.body, { contentType: res.headers.get("content-type") }),
  ]);
  const details: RequestDetails = {
    request: {
      method: req.method,
      url: req.url,
      headers: [...req.headers.entries()],
      cookies: cookiesOf(req.headers.get("cookie")),
      body: requestBody,
    },
    response: {
      status: res.status,
      headers: [...res.headers.entries()],
      body: responseBody,
    },
  };
  if (new URL(req.url).pathname === RPC_PATH) {
    details.rpc = decodeRpc(requestBody?.text ?? null, responseBody.text, deps.decode);
  }
  return details;
}
