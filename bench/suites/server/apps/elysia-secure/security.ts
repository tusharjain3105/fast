// PRD-153: the security Fast has by default, added to the Elysia bench apps the way an
// Elysia developer would: elysia-helmet for the fixed headers, and by hand what no
// maintained Elysia plugin does (a CSP with a fresh nonce per HTML response, a CSRF check,
// a body limit that also counts a chunked body, and a JSON prototype-key guard). Each
// matches Fast's default, read from packages/core/src/security, server/csrf.ts,
// validation/body-guard.ts and cli/src/body-limit.ts.
import { randomBytes } from "node:crypto";

import { Elysia } from "elysia";
import { helmet } from "elysia-helmet";

// ---------------------------------------------------------------------------
// Headers: Fast's six on every response (helmet), the CSP on HTML pages (below)
// ---------------------------------------------------------------------------

const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=()";

const securityHeaders = helmet({
  // Per response, with a nonce: written by hand below.
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: { policy: "same-origin" },
  crossOriginResourcePolicy: { policy: "same-origin" },
  // Fast does not send it (and this port sets it under the wrong header name).
  originAgentCluster: false,
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
  xContentTypeOptions: true,
  // Fast covers framing with frame-ancestors and sends none of these.
  xDnsPrefetchControl: false,
  xDownloadOptions: false,
  xFrameOptions: false,
  xPermittedCrossDomainPolicies: false,
  xPoweredBy: false,
  xXssProtection: false,
});

/** A new nonce for one HTML response: 16 random bytes, base64, as Fast makes them. */
export function newNonce(): string {
  return randomBytes(16).toString("base64");
}

/** Fast's default policy for a page sealed with `nonce`. */
export function pagePolicy(nonce: string): string {
  return (
    `default-src 'self'; script-src 'nonce-${nonce}' 'strict-dynamic' 'self' https:; ` +
    `style-src 'self' 'nonce-${nonce}'; style-src-attr 'unsafe-inline'; ` +
    "img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; " +
    "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
  );
}

// ---------------------------------------------------------------------------
// The body limit: 1 MiB, by Content-Length up front, counted when the body is chunked
// ---------------------------------------------------------------------------

export const BODY_LIMIT = 1_048_576;
const DECIMAL = /^\d+$/;

function tooLarge(): Response {
  return new Response("Payload Too Large", {
    status: 413,
    headers: { "Content-Type": "text/plain; charset=utf-8", Connection: "close" },
  });
}

const TOO_LARGE = Symbol("too large");

/** The body as text, read only up to the limit: past it, throws TOO_LARGE. */
async function readCapped(request: Request): Promise<string> {
  const body = request.body;
  if (body === null) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > BODY_LIMIT) {
      await reader.cancel();
      throw TOO_LARGE;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// ---------------------------------------------------------------------------
// CSRF: Fast's double-submit check, on what a cross-site page can send unpreflighted
// ---------------------------------------------------------------------------

const CSRF_COOKIE = "__Host-csrf";
const CSRF_HEADER = "x-csrf-token";
const CSRF_FIELD = "_csrf";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const CHECKED_TYPES = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
]);
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function typeEssence(request: Request): string | null {
  const type = request.headers.get("content-type");
  if (type === null) return null;
  return type.split(";")[0]?.trim().toLowerCase() ?? "";
}

function hasBody(request: Request): boolean {
  if (request.headers.has("transfer-encoding")) return true;
  const length = request.headers.get("content-length")?.trim();
  return length !== undefined && length !== "" && length !== "0";
}

function needsCsrfCheck(request: Request): boolean {
  if (!UNSAFE_METHODS.has(request.method)) return false;
  if (request.method !== "POST" && !hasBody(request)) return false;
  const essence = typeEssence(request);
  return essence === null || CHECKED_TYPES.has(essence);
}

function cookieValue(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

async function sentToken(request: Request): Promise<string | undefined> {
  const header = request.headers.get(CSRF_HEADER);
  if (header !== null) return header;
  const essence = typeEssence(request);
  if (essence === null || request.body === null) return undefined;
  try {
    if (essence === "text/plain") {
      const line = (await request.clone().text())
        .split(/\r?\n/)
        .find((each) => each.startsWith(`${CSRF_FIELD}=`));
      return line?.slice(CSRF_FIELD.length + 1);
    }
    const value = (await request.clone().formData()).get(CSRF_FIELD);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

async function hasValidToken(request: Request): Promise<boolean> {
  const cookie = cookieValue(request.headers.get("cookie"), CSRF_COOKIE);
  if (cookie === undefined || !TOKEN.test(cookie)) return false;
  const sent = await sentToken(request);
  return sent !== undefined && sameToken(sent, cookie);
}

function csrfRefusal(): Response {
  return new Response("Forbidden: this request has no valid CSRF token.", {
    status: 403,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

// ---------------------------------------------------------------------------
// The JSON guard: Fast's limits and its prototype keys, before any handler
// ---------------------------------------------------------------------------

const MAX_DEPTH = 64;
const MAX_KEYS = 1000;
const MAX_STRING = 1_048_576;
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

interface Issue {
  path: (string | number)[];
  message: string;
}

function isContainer(value: unknown): value is object {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return true;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** The first thing in a parsed body the guard refuses, or undefined. */
export function checkJson(root: unknown): Issue | undefined {
  const tooLong = `String longer than ${MAX_STRING} characters`;
  if (typeof root === "string") {
    return root.length > MAX_STRING ? { path: ["body"], message: tooLong } : undefined;
  }
  if (!isContainer(root)) return undefined;
  const stack: { value: object; depth: number; path: (string | number)[] }[] = [
    { value: root, depth: 1, path: ["body"] },
  ];
  while (stack.length > 0) {
    const frame = stack.pop() as { value: object; depth: number; path: (string | number)[] };
    const entries: [string | number, unknown][] = Array.isArray(frame.value)
      ? frame.value.map((item, index): [number, unknown] => [index, item])
      : Object.keys(frame.value).map((key): [string, unknown] => [
          key,
          (frame.value as Record<string, unknown>)[key],
        ]);
    if (!Array.isArray(frame.value) && entries.length > MAX_KEYS) {
      return { path: frame.path, message: `More than ${MAX_KEYS} keys in one object` };
    }
    for (const [key, child] of entries) {
      const path = [...frame.path, key];
      if (typeof key === "string") {
        if (PROTOTYPE_KEYS.has(key)) return { path, message: `Key "${key}" is not allowed` };
        if (key.length > MAX_STRING) {
          return { path, message: `Key longer than ${MAX_STRING} characters` };
        }
      }
      if (typeof child === "string") {
        if (child.length > MAX_STRING) return { path, message: tooLong };
        continue;
      }
      if (!isContainer(child)) continue;
      if (frame.depth + 1 > MAX_DEPTH) {
        return { path, message: `Nested deeper than ${MAX_DEPTH} levels` };
      }
      stack.push({ value: child, depth: frame.depth + 1, path });
    }
  }
  return undefined;
}

function unreadable(issue: Issue): Response {
  return new Response(
    JSON.stringify({
      type: "https://fast.dev/errors/validation",
      title: "Unreadable input",
      status: 400,
      issues: [issue],
    }),
    { status: 400, headers: { "Content-Type": "application/problem+json" } },
  );
}

const JSON_TYPE = /^application\/(?:[\w.+-]+\+)?json$/;

// ---------------------------------------------------------------------------
// The plugin
// ---------------------------------------------------------------------------

export const security = new Elysia({ name: "security" })
  .use(securityHeaders)
  .onRequest(({ request, set }) => {
    set.headers["permissions-policy"] = PERMISSIONS_POLICY;
    const declared = request.headers.get("content-length");
    if (declared !== null && DECIMAL.test(declared) && Number(declared) > BODY_LIMIT) {
      return tooLarge();
    }
    if (!needsCsrfCheck(request)) return;
    return hasValidToken(request).then((valid) => (valid ? undefined : csrfRefusal()));
  })
  // A chunked body has no length to refuse up front: it is counted as it is read.
  .onParse({ as: "global" }, async ({ request, contentType }) => {
    if (request.headers.get("content-length") !== null) return;
    if (!request.headers.has("transfer-encoding")) return;
    let text: string;
    try {
      text = await readCapped(request);
    } catch (error) {
      // A throw here is Elysia's 400 parse error, so the refusal is answered before the handler.
      if (error === TOO_LARGE) return TOO_LARGE;
      throw error;
    }
    const essence = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
    return JSON_TYPE.test(essence) ? JSON.parse(text) : text;
  })
  .onBeforeHandle({ as: "global" }, ({ body }) => {
    if (body === TOO_LARGE) return tooLarge();
    if (!isContainer(body)) return;
    const issue = checkJson(body);
    if (issue !== undefined) return unreadable(issue);
  });
