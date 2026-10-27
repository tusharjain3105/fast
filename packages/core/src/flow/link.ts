// PRD-150 FR6: link(event, { expires, otherDevice }) inside a step. The URL carries a
// random token and nothing else; only its SHA-256 is stored, with the run, the event and
// the expiry, saved in the step's own commit. Server code only.

import { parseDuration } from "./duration";
import { flowError } from "./errors";
import { randomBase62 } from "./ids";
import type { LinkRecord } from "./store";
import type { CompiledFlow, LinkOptions, LinkOtherDevice } from "./types";

/** Where links are opened: `/_fast/link/<token>`. */
export const FLOW_LINK_PATH = "/_fast/link";
export const DEFAULT_LINK_EXPIRY = "15m";
/** Wrong codes a `code` link takes before it is used up. */
export const LINK_CODE_TRIES = 5;
/** How long a used or expired link is kept, so a later click still explains itself. */
export const LINK_GRACE_MS = 86_400_000;

const MODES: ReadonlySet<string> = new Set(["continue-here", "code", "approve"]);
// About 190 bits: well past the 128 a token needs.
const TOKEN_LENGTH = 32;
const TOKEN = /^[0-9A-Za-z]{32}$/;
const CODE = /^\d{6}$/;

let configuredOrigin: string | null = null;
let originRequired = false;
let warnedHost = false;

/**
 * `server.origin` from fast.config.ts: links are built on it. `required` (fast start)
 * refuses to fall back to the request's Host header, which the visitor chooses.
 */
export function _setFlowLinkOrigin(
  origin: string | null,
  options: { readonly required?: boolean } = {},
): void {
  configuredOrigin = Object.is(origin, null) ? null : (origin as string).replace(/\/+$/, "");
  originRequired = options.required ?? false;
  warnedHost = false;
}

function sha256(text: string): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(text);
  return hasher.digest("hex");
}

export function isLinkToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

export function hashLinkToken(token: string): string {
  return sha256(`link\u0000${token}`);
}

/** The event id a link's event is applied with: the same for every click, so G1 replays it. */
export function linkEventId(token: string): string {
  return `lk_${sha256(`event\u0000${token}`).slice(0, 40)}`;
}

/** A `code` link's 6 digits, derived from the token so they never need storing in clear. */
export function linkCode(token: string): string {
  const value = Number.parseInt(sha256(`code\u0000${token}`).slice(0, 8), 16);
  return String(value % 1_000_000).padStart(6, "0");
}

export function isLinkCode(value: unknown): value is string {
  return typeof value === "string" && CODE.test(value);
}

export function hashLinkCode(runId: string, code: string): string {
  return sha256(`code\u0000${runId}\u0000${code}`);
}

/** The secret a device a link moved the run to holds in its cookie, hashed for the store. */
export function hashHandoffSecret(runId: string, secret: string): string {
  return sha256(`handoff\u0000${runId}\u0000${secret}`);
}

export function newHandoffSecret(): string {
  return randomBase62(22);
}

/** Two hex hashes compared in constant time. */
export function sameHash(a: string, b: string): boolean {
  if (!Object.is(a.length, b.length)) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index++) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return Object.is(diff, 0);
}

function browserOf(agent: string): string | null {
  if (/\bEdg(?:e|A|iOS)?\//.test(agent)) return "Edge";
  if (/\bOPR\//.test(agent)) return "Opera";
  if (/\bSamsungBrowser\//.test(agent)) return "Samsung Internet";
  if (/\bFirefox\/|\bFxiOS\//.test(agent)) return "Firefox";
  if (/Chrome\/|\bCriOS\/|\bChromium\//.test(agent)) return "Chrome";
  if (/\bSafari\//.test(agent) && /\bVersion\//.test(agent)) return "Safari";
  return null;
}

function systemOf(agent: string): string | null {
  if (/\b(?:iPhone|iPad|iPod)\b/.test(agent)) return "iOS";
  if (/\bAndroid\b/.test(agent)) return "Android";
  if (/\bCrOS\b/.test(agent)) return "ChromeOS";
  if (/\bWindows\b/.test(agent)) return "Windows";
  if (/\bMac OS X\b|\bMacintosh\b/.test(agent)) return "macOS";
  if (/\bLinux\b/.test(agent)) return "Linux";
  return null;
}

/** "Chrome on macOS" from a User-Agent; null when neither part is known. No lookup, no guess. */
export function describeDevice(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const browser = browserOf(userAgent);
  const system = systemOf(userAgent);
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system;
}

/** What a step knows when one of its hooks calls link(). */
export interface LinkSite {
  readonly flow: CompiledFlow;
  readonly runId: string;
  readonly now: number;
  readonly request: Request | undefined;
  readonly page: string | undefined;
}

function linkError(flow: CompiledFlow, message: string): Error {
  return flowError("FLOW_LINK", flow.name, `flow "${flow.name}": link() ${message}`);
}

// Every spec the flow has for `event`: one marked from "page" would let a page send it
// without the link, which is then no check at all.
function checkEvent(flow: CompiledFlow, event: unknown): string {
  if (typeof event !== "string" || Object.is(event, "")) {
    throw linkError(flow, "takes the name of an event");
  }
  const specs = [flow.on[event], ...Object.values(flow.states).map((state) => state.on[event])];
  const found = specs.filter((spec) => !Object.is(spec, undefined));
  if (Object.is(found.length, 0)) throw linkError(flow, `names "${event}", which is not an event`);
  if (found.some((spec) => Object.is(spec?.from, "page"))) {
    throw linkError(
      flow,
      `needs a server-only event, but "${event}" is marked from: "page": any page could send it ` +
        "without the link. Give the link its own event, such as linkVerified.",
    );
  }
  return event;
}

function originOf(flow: CompiledFlow, request: Request | undefined): string {
  if (!Object.is(configuredOrigin, null)) return configuredOrigin as string;
  // A request's Host header is whatever the sender wrote: an emailed link built on it
  // could point at another site, and carry a live token there.
  if (originRequired || Object.is(process.env.NODE_ENV, "production")) {
    throw linkError(
      flow,
      "needs server.origin in fast.config.ts in production, such as " +
        '{ server: { origin: "https://example.com" } }: the Host header is the visitor\'s ' +
        "to choose, so an emailed link is never built on it",
    );
  }
  if (request) {
    try {
      const origin = new URL(request.url).origin;
      if (!warnedHost) {
        warnedHost = true;
        console.warn(
          `[flows] link() built a URL on this request's host (${origin}); set server.origin ` +
            "in fast.config.ts, which production requires",
        );
      }
      return origin;
    } catch {
      // Fall through to the error below.
    }
  }
  throw linkError(
    flow,
    "builds an absolute URL but has no origin here: set server.origin in fast.config.ts, " +
      "or call link() in a step a request caused",
  );
}

/** A new link: the URL to send, and the row the step saves. */
export function createLink(
  site: LinkSite,
  event: unknown,
  options: LinkOptions | undefined,
): { readonly url: string; readonly record: LinkRecord; readonly token: string } {
  const { flow } = site;
  const name = checkEvent(flow, event);
  const mode = options?.otherDevice as unknown;
  if (typeof mode !== "string" || !MODES.has(mode)) {
    throw linkError(flow, 'needs otherDevice: "continue-here", "code" or "approve"');
  }
  const expires = options?.expires ?? DEFAULT_LINK_EXPIRY;
  const ms = typeof expires === "string" ? parseDuration(expires) : null;
  if (Object.is(ms, null) || (ms as number) <= 0) {
    throw linkError(flow, `expires ${JSON.stringify(expires)} is not a duration (such as 15m)`);
  }
  const origin = originOf(flow, site.request);
  const token = randomBase62(TOKEN_LENGTH);
  const record: LinkRecord = {
    hash: hashLinkToken(token),
    flow: flow.name,
    runId: site.runId,
    event: name,
    mode: mode as LinkOtherDevice,
    page: flow.page ?? site.page ?? "/",
    device: describeDevice(site.request?.headers.get("user-agent")),
    createdAt: site.now,
    expiresAt: site.now + (ms as number),
    codeHash: Object.is(mode, "code") ? hashLinkCode(site.runId, linkCode(token)) : null,
    codeTries: 0,
    usedAt: null,
    usedBy: null,
    result: null,
  };
  return { url: `${origin}${FLOW_LINK_PATH}/${token}`, record, token };
}
