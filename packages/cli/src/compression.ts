// PRD-143: `fast start` compresses text responses with Brotli or gzip, per the
// request's Accept-Encoding. It runs on the response the security headers and
// sealing (PRD-77) already finished, so a nonce is in the bytes it compresses.

import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";

export type Encoding = "br" | "gzip";

/** Responses smaller than this are sent as they are: the framing would eat the saving. */
export const MIN_COMPRESS_BYTES = 1024;

// Quality 11 is Brotli's best and is paid once for a shared page or a static route;
// a per-response page takes 5, close in size at a fraction of the time.
const BROTLI_ONCE_QUALITY = 11;
const BROTLI_PER_RESPONSE_QUALITY = 5;
// What the shared-page cache may hold, in compressed bytes, before it evicts.
const SHARED_CACHE_BYTES = 32 * 1024 * 1024;

const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/** The `server.compression` field of fast.config.ts: on unless it is `false`. */
export function readCompression(server: unknown): boolean {
  if (server === null || typeof server !== "object") return true;
  const value = (server as { compression?: unknown }).compression;
  if (value === undefined) return true;
  if (typeof value !== "boolean") {
    throw new Error(
      `fast.config.ts server.compression must be true or false, not ${String(value)}.`,
    );
  }
  return value;
}

/** The encoding to send for an Accept-Encoding header: br first, then gzip, else none. */
export function pickEncoding(header: string | null): Encoding | null {
  if (header === null || Object.is(header.trim(), "")) return null;
  const qualities = new Map<string, number>();
  for (const part of header.split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (Object.is(name, "")) continue;
    let quality = 1;
    for (const param of params) {
      const [key, value] = param.trim().split("=");
      if (Object.is(key, "q")) quality = Number.parseFloat(value ?? "");
    }
    qualities.set(name, Number.isNaN(quality) ? 0 : quality);
  }
  const wildcard = qualities.get("*");
  const accepts = (encoding: Encoding): boolean => (qualities.get(encoding) ?? wildcard ?? 0) > 0;
  if (accepts("br")) return "br";
  if (accepts("gzip")) return "gzip";
  return null;
}

/** HTML, JS, CSS, JSON and SVG. */
export function isCompressibleType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const type = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  return (
    Object.is(type, "text/html") ||
    Object.is(type, "text/css") ||
    Object.is(type, "text/javascript") ||
    Object.is(type, "application/javascript") ||
    Object.is(type, "application/json") ||
    type.endsWith("+json") ||
    Object.is(type, "image/svg+xml")
  );
}

/** Bytes a Response can take as its body. */
export type Bytes = Uint8Array<ArrayBuffer>;

type EncodeFn = (bytes: Bytes, encoding: Encoding, once: boolean) => Promise<Bytes>;

export interface CompressorOptions {
  /** Replaces the encoder; tests count calls through it. */
  encode?: EncodeFn;
  /** What the shared-page cache holds, in compressed bytes, before it evicts. */
  sharedCacheBytes?: number;
}

/**
 * What static routes may keep in memory: PRD-106's publicMaxMemoryBytes limits, with
 * `held` counting what is already kept (the public files read into memory).
 */
export interface StaticBudget {
  readonly file: number;
  readonly total: number;
  held: number;
}

export function createStaticBudget(
  limits: { file: number; total: number },
  held: number,
): StaticBudget {
  return { file: limits.file, total: limits.total, held };
}

// For a caller that passes none, as a test does.
function unlimitedBudget(): StaticBudget {
  return createStaticBudget({ file: Number.POSITIVE_INFINITY, total: Number.POSITIVE_INFINITY }, 0);
}

// Responses the server must not compress, whatever their type: the request issued the
// CSRF token, which a compressed page beside reflected input would leak (BREACH).
const uncompressed = new WeakSet<Response>();

/** Marks `response` to be sent as it is. Internal. */
export function _leaveUncompressed(response: Response): Response {
  uncompressed.add(response);
  return response;
}

export interface Compressor {
  /** `bytes` in `encoding`; `once` is true when the result is kept and reused. */
  encode: EncodeFn;
  /** A finished response, compressed for `req` when it is text and large enough. */
  respond(req: Request, response: Response): Response | Promise<Response>;
  /**
   * `respond` for a response the server built itself and knows to be a 200 of a compressible
   * type, already carrying `Vary: Accept-Encoding`, with no cookie, CSRF token,
   * Content-Encoding or Cache-Control: only the request is read.
   */
  respondFinished(req: Request, response: Response): Response | Promise<Response>;
  /**
   * A static route's Response compressed in each encoding now, answered per request from
   * what was kept; the Response itself when it is not worth compressing.
   */
  staticRoute(
    response: Response,
    budget?: StaticBudget,
  ): Promise<Response | ((req: Request) => Response)>;
}

async function defaultEncode(bytes: Bytes, encoding: Encoding, once: boolean): Promise<Bytes> {
  if (Object.is(encoding, "gzip")) return new Uint8Array(await gzipAsync(bytes));
  const quality = once ? BROTLI_ONCE_QUALITY : BROTLI_PER_RESPONSE_QUALITY;
  return new Uint8Array(
    await brotliAsync(bytes, {
      params: {
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
        [zlibConstants.BROTLI_PARAM_QUALITY]: quality,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
      },
    }),
  );
}

function withVary(headers: Headers): void {
  const vary = headers.get("vary");
  if (vary === null || Object.is(vary.trim(), "")) {
    headers.set("Vary", "Accept-Encoding");
    return;
  }
  const varied = vary.split(",").map((name) => name.trim().toLowerCase());
  if (varied.includes("accept-encoding") || varied.includes("*")) return;
  headers.set("Vary", `${vary}, Accept-Encoding`);
}

function varied(response: Response): Response {
  try {
    withVary(response.headers);
    return response;
  } catch {
    // Immutable headers (a fetched response): set on a copy.
    const headers = new Headers(response.headers);
    withVary(headers);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

// One that holds a secret: the CSRF token was issued for it, or it sets a cookie.
function holdsSecret(response: Response): boolean {
  return uncompressed.has(response) || response.headers.has("set-cookie");
}

// A response whose body the encoder must not touch, whatever its type says.
function isLeftAlone(response: Response): boolean {
  if (response.status < 200 || Object.is(response.status, 204)) return true;
  if (Object.is(response.status, 206)) return true;
  if (response.headers.has("content-encoding")) return true;
  return /\bno-transform\b/i.test(response.headers.get("cache-control") ?? "");
}

// The same bytes for every visitor: a public Cache-Control and no per-response nonce.
function isShared(headers: Headers): boolean {
  const cacheControl = headers.get("cache-control") ?? "";
  if (!/\bpublic\b/i.test(cacheControl) || /\b(?:private|no-store)\b/i.test(cacheControl)) {
    return false;
  }
  const policy =
    (headers.get("content-security-policy") ?? "") +
    (headers.get("content-security-policy-report-only") ?? "");
  return !policy.includes("'nonce-");
}

// A strong ETag names the identity bytes; an encoded copy carries the weak form of it.
function weakened(etag: string): string {
  return etag.startsWith("W/") ? etag : `W/${etag}`;
}

function variantTag(etag: string, encoding: Encoding | null): string {
  if (encoding === null) return etag;
  return etag.endsWith('"') ? `${etag.slice(0, -1)}-${encoding}"` : `${etag}-${encoding}`;
}

function matchesAny(header: string | null, tags: readonly string[]): boolean {
  if (header === null) return false;
  const bare = tags.map((tag) => tag.replace(/^W\//, ""));
  return header.split(",").some((candidate) => {
    const trimmed = candidate.trim();
    return Object.is(trimmed, "*") || bare.includes(trimmed.replace(/^W\//, ""));
  });
}

function digest(bytes: Bytes): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

interface SharedEntry {
  bytes: Bytes;
}

/** One compressor per server: its shared-page cache lives as long as the server does. */
export function createCompressor(options: CompressorOptions = {}): Compressor {
  const encode = options.encode ?? defaultEncode;
  const sharedCacheBytes = options.sharedCacheBytes ?? SHARED_CACHE_BYTES;
  // Insertion order is recency: a hit is re-inserted, the oldest goes first.
  const shared = new Map<string, SharedEntry>();
  let sharedBytes = 0;
  const pending = new Map<string, Promise<Bytes>>();

  function remember(key: string, entry: SharedEntry): void {
    shared.set(key, entry);
    sharedBytes += entry.bytes.length;
    while (sharedBytes > sharedCacheBytes && shared.size > 1) {
      const oldest = shared.keys().next().value;
      if (oldest === undefined) return;
      sharedBytes -= shared.get(oldest)?.bytes.length ?? 0;
      shared.delete(oldest);
    }
  }

  async function encodeShared(bytes: Bytes, encoding: Encoding): Promise<Bytes> {
    const key = `${encoding}:${bytes.length}:${digest(bytes)}`;
    const hit = shared.get(key);
    if (hit !== undefined) {
      shared.delete(key);
      shared.set(key, hit);
      return hit.bytes;
    }
    // Requests that arrive while the first is compressing wait for it.
    const running = pending.get(key);
    if (running !== undefined) return running;
    const encodingNow = encode(bytes, encoding, true);
    pending.set(key, encodingNow);
    try {
      const encoded = await encodingNow;
      remember(key, { bytes: encoded });
      return encoded;
    } finally {
      pending.delete(key);
    }
  }

  async function compressed(
    response: Response,
    headers: Headers,
    encoding: Encoding,
  ): Promise<Response> {
    const bytes = await response.bytes();
    const init = { status: response.status, statusText: response.statusText, headers };
    if (bytes.length < MIN_COMPRESS_BYTES) return new Response(bytes, init);
    let encoded: Bytes;
    try {
      encoded = isShared(headers)
        ? await encodeShared(bytes, encoding)
        : await encode(bytes, encoding, false);
    } catch {
      // A failed encoder costs the saving, never the response.
      return new Response(bytes, init);
    }
    headers.set("Content-Encoding", encoding);
    headers.delete("Content-Length");
    const etag = headers.get("etag");
    if (etag !== null) headers.set("ETag", weakened(etag));
    return new Response(encoded, init);
  }

  function respond(req: Request, response: Response): Response | Promise<Response> {
    if (holdsSecret(response)) return response;
    // A 304 has no type of its own; it stands for the body the GET would send.
    if (Object.is(response.status, 304)) return varied(response);
    if (!isCompressibleType(response.headers.get("content-type"))) return response;
    if (isLeftAlone(response)) return response;
    if (Object.is(req.method, "HEAD")) return varied(response);
    const encoding = pickEncoding(req.headers.get("accept-encoding"));
    const withVaryHeader = varied(response);
    if (encoding === null) return withVaryHeader;
    return compressed(withVaryHeader, withVaryHeader.headers, encoding);
  }

  function respondFinished(req: Request, response: Response): Response | Promise<Response> {
    if (Object.is(req.method, "HEAD")) return response;
    const encoding = pickEncoding(req.headers.get("accept-encoding"));
    if (encoding === null) return response;
    return compressed(response, response.headers, encoding);
  }

  async function staticRoute(
    response: Response,
    budget: StaticBudget = unlimitedBudget(),
  ): Promise<Response | ((req: Request) => Response)> {
    if (holdsSecret(response)) return response;
    if (!isCompressibleType(response.headers.get("content-type"))) return response;
    if (response.status < 200 || response.status >= 300) return response;
    if (isLeftAlone(response)) return response;
    // A Blob's size is known without reading a file-backed body.
    const blob = await response.clone().blob();
    const size = blob.size;
    // Vary on one served as it is too, as the dynamic path sets it on every text response.
    if (size < MIN_COMPRESS_BYTES) return varied(response);
    // What is kept is the identity copy plus both encodings. The identity must fit before
    // any work; gzip, the cheap one, goes next, and Brotli at quality 11 only once the whole
    // footprint fits with gzip's size standing in for Brotli's, which is no larger.
    if (size > budget.file || budget.held + size > budget.total) return varied(response);
    const identity = new Uint8Array(await blob.arrayBuffer());

    let bodies: Record<Encoding, Bytes>;
    try {
      const gzipped = await encode(identity, "gzip", true);
      if (budget.held + identity.length + gzipped.length * 2 > budget.total) {
        return varied(response);
      }
      bodies = { gzip: gzipped, br: await encode(identity, "br", true) };
    } catch {
      return varied(response);
    }
    const kept = identity.length + bodies.br.length + bodies.gzip.length;
    if (budget.held + kept > budget.total) return varied(response);
    budget.held += kept;
    const base = response.headers.get("etag") ?? `"${digest(identity).slice(0, 16)}"`;
    const tags = [variantTag(base, null), variantTag(base, "br"), variantTag(base, "gzip")];
    const { status, statusText } = response;

    function headersFor(encoding: Encoding | null): Headers {
      const headers = new Headers(response.headers);
      withVary(headers);
      headers.set("ETag", variantTag(base, encoding));
      if (encoding !== null) {
        headers.set("Content-Encoding", encoding);
        // The identity's length is not this body's; Bun sets the right one.
        headers.delete("Content-Length");
      }
      return headers;
    }
    // Built once: each request copies them into its own Response.
    const headerSets = {
      identity: headersFor(null),
      br: headersFor("br"),
      gzip: headersFor("gzip"),
    };

    return (req) => {
      const encoding = pickEncoding(req.headers.get("accept-encoding"));
      const headers = headerSets[encoding ?? "identity"];
      if (matchesAny(req.headers.get("if-none-match"), tags)) {
        const notModified = new Headers({ ETag: headers.get("etag") ?? base });
        const cacheControl = headers.get("cache-control");
        if (cacheControl !== null) notModified.set("Cache-Control", cacheControl);
        notModified.set("Vary", headers.get("vary") ?? "Accept-Encoding");
        return new Response(null, { status: 304, headers: notModified });
      }
      const body = encoding === null ? identity : bodies[encoding];
      if (Object.is(req.method, "HEAD")) {
        const head = new Headers(headers);
        head.set("Content-Length", String(body.length));
        return new Response(null, { status, statusText, headers: head });
      }
      return new Response(body, { status, statusText, headers: new Headers(headers) });
    };
  }

  return { encode, respond, respondFinished, staticRoute };
}
