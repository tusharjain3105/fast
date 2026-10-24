// ---------------------------------------------------------------------------
// csp-violations.ts: CSP violations made visible in fast dev (PRD-77 FR5).
//
// The dev client listens for the browser's securitypolicyviolation event, shows
// each violation in the error overlay and posts it here; the dev server prints it
// once. Reported, never fatal: nothing here stops a render or a request.
// ---------------------------------------------------------------------------

import { CSP_SOURCE_KEYS } from "../../core/src/config/keys";

/** Where the dev client posts each violation. Dev only: fast start has no such path. */
export const CSP_REPORT_PATH = "/__fast_csp";

export interface Violation {
  directive: string;
  /** "inline", "eval" or the URL the policy refused. */
  blocked: string;
  /** The page's path and query. */
  document: string;
  source?: string;
  line?: number;
  column?: number;
  sample?: string;
  /** Sent as Content-Security-Policy-Report-Only: reported, not blocked. */
  reportOnly: boolean;
}

const MAX_TEXT = 300;

/** The largest report the endpoint reads. */
export const MAX_REPORT_BYTES = 16_384;

// A violation an extension's injected code caused is not the app's to fix.
const EXTENSION_SOURCE = /^(?:chrome-extension|moz-extension|safari-web-extension):/i;

// The page sent this text, so it is kept away from the terminal's escape sequences.
function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  return text === "" ? undefined : text.slice(0, MAX_TEXT);
}

function cleanNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

// Same origin as the dev server, so the path is the part that tells pages apart.
function pathOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    const url = new URL(value);
    return url.protocol.startsWith("http") ? url.pathname + url.search : value;
  } catch {
    return value;
  }
}

/** A report from the dev client, cleaned; null for anything that is not one. */
export function parseViolation(body: unknown): Violation | null {
  if (body === null || typeof body !== "object") return null;
  const report = body as Record<string, unknown>;
  const directive = cleanText(report.directive);
  const blocked = cleanText(report.blocked);
  if (directive === undefined || blocked === undefined) return null;
  const source = cleanText(report.source);
  if (EXTENSION_SOURCE.test(blocked) || EXTENSION_SOURCE.test(source ?? "")) return null;
  return {
    directive,
    blocked,
    document: pathOf(cleanText(report.document)) ?? "",
    source: pathOf(source),
    line: cleanNumber(report.line),
    column: cleanNumber(report.column),
    sample: cleanText(report.sample),
    reportOnly: Object.is(report.disposition, "report"),
  };
}

const KEY_OF_DIRECTIVE = new Map<string, string>(
  CSP_SOURCE_KEYS.map(([key, directive]) => [directive, key]),
);

// script-src-elem and the like are refinements the config does not set apart.
function configKeyFor(directive: string): string | undefined {
  return KEY_OF_DIRECTIVE.get(directive.replace(/-(elem|attr)$/, ""));
}

/** One terminal line: the directive, what it blocked, where, and how to allow a URL. */
export function describeViolation(violation: Violation): string {
  const { directive, blocked, document, source, line, column, sample } = violation;
  const isUrl = /^[a-z][a-z0-9+.-]*:/i.test(blocked);
  const what = isUrl ? blocked : `${blocked} content`;
  let text = `CSP violation${violation.reportOnly ? " (report only)" : ""}: ${directive} blocked ${what}`;
  text += ` on ${document === "" ? "the page" : document}`;
  if (source !== undefined && line !== undefined) {
    text += ` (${source}:${line}${column === undefined ? "" : `:${column}`})`;
  }
  if (sample !== undefined) text += ` "${sample}"`;
  const key = configKeyFor(directive);
  if (isUrl && key !== undefined) {
    text += `. To allow it, add its origin to security.csp.${key} in fast.config.ts`;
  }
  return text;
}

function keyOf(violation: Violation): string {
  const { directive, blocked, document, source, line, column } = violation;
  return [directive, blocked, document, source, line, column].join("|");
}

// Enough to stay quiet through a session; cleared rather than grown without bound.
const MAX_SEEN = 1000;

export interface ViolationLog {
  receive(body: unknown): "printed" | "repeat" | "invalid";
}

/** Prints each distinct violation once, through `print`. */
export function createViolationLog(print: (line: string) => void): ViolationLog {
  const seen = new Set<string>();
  return {
    receive(body: unknown): "printed" | "repeat" | "invalid" {
      const violation = parseViolation(body);
      if (violation === null) return "invalid";
      const key = keyOf(violation);
      if (seen.has(key)) return "repeat";
      if (seen.size >= MAX_SEEN) seen.clear();
      seen.add(key);
      print(describeViolation(violation));
      return "printed";
    },
  };
}

function answer(status: number): Response {
  return new Response(null, { status });
}

// Reads at most `limit` bytes; null when the body is longer.
async function readCapped(request: Request, limit: number): Promise<string | null> {
  if (request.body === null) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * The dev endpoint. Only the page's own JSON is read: a cross-site page could
 * otherwise post a plain-text "report" without a preflight and print a spoofed line
 * telling the developer to allow its origin. Never throws.
 */
export async function receiveViolationRequest(
  request: Request,
  log: ViolationLog,
): Promise<Response> {
  if (Object.is(request.headers.get("sec-fetch-site"), "cross-site")) return answer(403);
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(?:;|$)/i.test(type)) return answer(415);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > MAX_REPORT_BYTES) return answer(413);
  try {
    const text = await readCapped(request, MAX_REPORT_BYTES);
    if (text === null) return answer(413);
    log.receive(JSON.parse(text));
  } catch {
    // Unreadable or not JSON: nothing to print.
  }
  return answer(204);
}
