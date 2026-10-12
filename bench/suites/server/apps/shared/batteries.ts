// What every batteries app shares: session signing, the echo validator and the log sink.
// Each app wires these in through its own framework's hooks; only the work is shared, so
// the comparison is of the hooks, not of five different HMAC or validation libraries.
import { timingSafeEqual } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Extensionless: the root tsc reaches this file and refuses a .ts specifier.
import { ECHO_BODY } from "./page";

export interface SessionUser {
  id: string;
  name: string;
}

// A fixed test secret: the benchmark needs a stable cookie, not a secure one.
const SESSION_SECRET = "fast-bench-batteries-secret";
const USERS: Record<string, SessionUser> = { "7": { id: "7", name: "Ada" } };

function signature(userId: string): string {
  return new Bun.CryptoHasher("sha256", SESSION_SECRET).update(userId).digest("base64url");
}

/** The `sid` cookie value for a user: `<id>.<hmac>`. */
export function signSession(userId: string): string {
  return `${userId}.${signature(userId)}`;
}

/** The user a `sid` cookie names, or null when it is missing, forged or unknown. */
export function verifySession(cookieValue: string | undefined): SessionUser | null {
  if (cookieValue === undefined || cookieValue === "") return null;
  const dot = cookieValue.lastIndexOf(".");
  if (dot <= 0) return null;
  const userId = cookieValue.slice(0, dot);
  const given = Buffer.from(cookieValue.slice(dot + 1));
  const expected = Buffer.from(signature(userId));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return USERS[userId] ?? null;
}

export const SESSION_COOKIE_NAME = "sid";
/** What k6 and the conformance test send on every request. */
export const SESSION_COOKIE = `${SESSION_COOKIE_NAME}=${signSession("7")}`;
export const ME_BODY: SessionUser = { id: "7", name: "Ada" };

export const UNAUTHORIZED_BODY = { error: "unauthorized" };
export const INVALID_BODY = { error: "invalid body" };
export const INTERNAL_BODY = { error: "internal" };

export type EchoBody = typeof ECHO_BODY;

/** The one validator every app runs on POST /echo. */
export function isEchoBody(body: unknown): body is EchoBody {
  if (typeof body !== "object" || body === null) return false;
  const value = body as Record<string, unknown>;
  return (
    typeof value.id === "number" &&
    typeof value.name === "string" &&
    Array.isArray(value.tags) &&
    value.tags.every((tag) => typeof tag === "string") &&
    typeof value.active === "boolean"
  );
}

export const CORS_ORIGIN = "*";
export const CORS_METHODS = "GET,POST,OPTIONS";
export const CORS_HEADERS = "content-type,x-request-id";
export const CORS_MAX_AGE = "86400";

/** The incoming `x-request-id`, or a new one. */
export function requestId(incoming: string | null | undefined): string {
  return incoming === null || incoming === undefined || incoming === ""
    ? crypto.randomUUID()
    : incoming;
}

export function serverTiming(startedAt: number): string {
  return `app;dur=${(performance.now() - startedAt).toFixed(3)}`;
}

export interface LogEntry {
  method: string;
  path: string;
  status: number;
  ms: number;
  id: string;
}

/** Every batteries app appends here, so a terminal's speed is never what is measured. */
export const LOG_PATH = join(tmpdir(), "fast-bench-batteries.log");
// Truncated past this, so a long load run cannot fill the disk.
const LOG_ROTATE_BYTES = 64 * 1024 * 1024;

let sink: Bun.FileSink | null = null;
let written = 0;

function openSink(): Bun.FileSink {
  writeFileSync(LOG_PATH, "");
  return Bun.file(LOG_PATH).writer({ highWaterMark: 64 * 1024 });
}

/** One JSON line per request. */
export function log(entry: LogEntry): void {
  const line = `${JSON.stringify(entry)}\n`;
  if (sink === null || written > LOG_ROTATE_BYTES) {
    void sink?.end();
    sink = openSink();
    written = 0;
  }
  sink.write(line);
  written += line.length;
}
