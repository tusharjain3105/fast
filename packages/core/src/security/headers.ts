// ---------------------------------------------------------------------------
// security/headers.ts: the security headers and the Content-Security-Policy
// Fast sends (PRD-77 FR3, FR4).
//
// The policy is strict by default and a config can only add to it: each
// configured source list is appended to its directive's baseline, and turning a
// protection off is a setting of its own. Fast's own inline content is allowed
// by the response's nonce or hashes (ssr/inline-sources.ts), never by
// 'unsafe-inline'.
// ---------------------------------------------------------------------------

import type {
  CrossOriginOpenerPolicyValue,
  CrossOriginResourcePolicyValue,
  PermissionsFeature,
  ReferrerPolicyValue,
} from "../config";
import { CSP_SOURCE_KEYS } from "../config/keys";
import type { InlineSources } from "../ssr/inline-sources";

export type CspSourceKey = (typeof CSP_SOURCE_KEYS)[number][0];

/** Source lists by directive key, as a config or the dev server adds them. */
export type CspAdditions = Partial<Record<CspSourceKey, readonly string[]>>;

export interface CspSettings {
  additions: CspAdditions;
  reportOnly: boolean;
  styleAttributes: boolean;
  reportTo: string | undefined;
}

export interface HstsSettings {
  maxAge: number;
  includeSubDomains: boolean;
  preload: boolean;
}

export interface HeaderSettings {
  hsts: HstsSettings | false;
  contentTypeOptions: boolean;
  referrerPolicy: ReferrerPolicyValue | false;
  permissionsPolicy: Partial<Record<PermissionsFeature, readonly string[]>> | false;
  crossOriginOpenerPolicy: CrossOriginOpenerPolicyValue | false;
  crossOriginResourcePolicy: CrossOriginResourcePolicyValue | false;
}

/** A `security` config with every default filled in. */
export interface SecuritySettings {
  csp: CspSettings | false;
  headers: HeaderSettings | false;
}

export const DEFAULT_PERMISSIONS: Partial<Record<PermissionsFeature, readonly string[]>> = {
  camera: [],
  microphone: [],
  geolocation: [],
  payment: [],
};

export const DEFAULT_SECURITY: SecuritySettings = {
  csp: { additions: {}, reportOnly: false, styleAttributes: true, reportTo: undefined },
  headers: {
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: false },
    contentTypeOptions: true,
    referrerPolicy: "strict-origin-when-cross-origin",
    permissionsPolicy: DEFAULT_PERMISSIONS,
    crossOriginOpenerPolicy: "same-origin",
    crossOriginResourcePolicy: "same-origin",
  },
};

const DIRECTIVE_OF = new Map<CspSourceKey, string>(
  CSP_SOURCE_KEYS.map(([key, directive]) => [key, directive]),
);

/** Header token of each Permissions-Policy feature. */
export function permissionsToken(feature: string): string {
  return feature.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

// The reporting group the CSP names when it has a report URL.
const REPORT_GROUP = "fast-csp";

// Placed in the order the policy is written. A directive missing here takes
// default-src as its baseline, so an addition to it keeps what default-src allowed.
const BASELINE: [CspSourceKey, string[]][] = [
  ["defaultSrc", ["'self'"]],
  // The inline sources and 'strict-dynamic' are put ahead of these. Browsers that
  // understand 'strict-dynamic' ignore 'self' and https:; older ones fall back to them.
  ["scriptSrc", ["'self'", "https:"]],
  ["styleSrc", ["'self'"]],
  ["imgSrc", ["'self'", "data:", "blob:"]],
  ["fontSrc", ["'self'"]],
  ["connectSrc", ["'self'"]],
  // Under 'strict-dynamic' a worker would otherwise fall back to script-src and be refused.
  ["workerSrc", ["'self'"]],
  ["mediaSrc", []],
  ["frameSrc", []],
  ["manifestSrc", []],
  ["baseUri", ["'self'"]],
  ["formAction", ["'self'"]],
  ["frameAncestors", ["'none'"]],
];

function listOnce(sources: readonly string[]): string[] {
  return [...new Set(sources)];
}

/**
 * The policy for one response. `inline` is what the response's own inline content needs;
 * `extra` is added by the server itself (dev tooling) on top of the config's additions.
 */
export function buildCsp(
  settings: CspSettings,
  inline: InlineSources | undefined,
  extra: CspAdditions = {},
): string {
  const added = (key: CspSourceKey): string[] => [
    ...(settings.additions[key] ?? []),
    ...(extra[key] ?? []),
  ];
  const defaults = listOnce(["'self'", ...added("defaultSrc")]);
  const parts: string[] = [];
  for (const [key, baseline] of BASELINE) {
    const directive = DIRECTIVE_OF.get(key) ?? key;
    const additions = added(key);
    let sources: string[];
    if (Object.is(key, "defaultSrc")) {
      sources = defaults;
    } else if (Object.is(key, "scriptSrc")) {
      sources = [...(inline?.scriptSrc ?? []), "'strict-dynamic'", ...baseline, ...additions];
    } else if (Object.is(key, "styleSrc")) {
      sources = [...baseline, ...(inline?.styleSrc ?? []), ...additions];
    } else if (baseline.length === 0) {
      // Only written when something is added, starting from what default-src allows.
      if (additions.length === 0) continue;
      sources = [...defaults, ...additions];
    } else if (Object.is(baseline[0], "'none'") && additions.length > 0) {
      sources = additions;
    } else {
      sources = [...baseline, ...additions];
    }
    parts.push(`${directive} ${listOnce(sources).join(" ")}`);
    if (Object.is(key, "styleSrc") && settings.styleAttributes) {
      parts.push("style-src-attr 'unsafe-inline'");
    }
  }
  parts.push("object-src 'none'");
  if (settings.reportTo !== undefined) {
    parts.push(`report-uri ${settings.reportTo}`, `report-to ${REPORT_GROUP}`);
  }
  return parts.join("; ");
}

function permissionsValue(policy: Partial<Record<PermissionsFeature, readonly string[]>>): string {
  return Object.entries(policy)
    .map(([feature, allow]) => {
      const token = permissionsToken(feature);
      if ((allow ?? []).includes("*")) return `${token}=*`;
      const list = (allow ?? []).map((entry) => (Object.is(entry, "self") ? "self" : `"${entry}"`));
      return `${token}=(${list.join(" ")})`;
    })
    .join(", ");
}

/** The headers every response gets, in the order they are written. */
export function commonSecurityHeaders(
  settings: SecuritySettings,
  production: boolean,
): [string, string][] {
  const headers = settings.headers;
  if (headers === false) return [];
  const list: [string, string][] = [];
  // Over plain http in development HSTS would lock the browser out of localhost.
  if (production && headers.hsts !== false) {
    const { maxAge, includeSubDomains, preload } = headers.hsts;
    list.push([
      "Strict-Transport-Security",
      `max-age=${maxAge}${includeSubDomains ? "; includeSubDomains" : ""}${preload ? "; preload" : ""}`,
    ]);
  }
  if (headers.contentTypeOptions) list.push(["X-Content-Type-Options", "nosniff"]);
  if (headers.referrerPolicy !== false) list.push(["Referrer-Policy", headers.referrerPolicy]);
  if (headers.permissionsPolicy !== false) {
    const value = permissionsValue(headers.permissionsPolicy);
    if (value !== "") list.push(["Permissions-Policy", value]);
  }
  if (headers.crossOriginOpenerPolicy !== false) {
    list.push(["Cross-Origin-Opener-Policy", headers.crossOriginOpenerPolicy]);
  }
  if (headers.crossOriginResourcePolicy !== false) {
    list.push(["Cross-Origin-Resource-Policy", headers.crossOriginResourcePolicy]);
  }
  return list;
}

/** The CSP headers of an HTML response: the policy, and where reports go when set. */
export function cspHeaders(
  settings: SecuritySettings,
  inline: InlineSources | undefined,
  extra?: CspAdditions,
): [string, string][] {
  const csp = settings.csp;
  if (csp === false) return [];
  const name = csp.reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
  const list: [string, string][] = [[name, buildCsp(csp, inline, extra)]];
  if (csp.reportTo !== undefined) {
    list.push(["Reporting-Endpoints", `${REPORT_GROUP}="${csp.reportTo}"`]);
  }
  return list;
}

// Stands for the response's nonce source in a policy worked out once. A config source can
// hold no NUL, so it cannot occur in one by chance.
const NONCE_SOURCE_SLOT = "'nonce-\u0000'";

function singleNonce(inline: InlineSources | undefined): string | null {
  if (inline === undefined || inline.scriptSrc.length !== 1 || inline.styleSrc.length !== 1) {
    return null;
  }
  const [source] = inline.scriptSrc;
  if (source === undefined || !source.startsWith("'nonce-")) return null;
  return Object.is(source, inline.styleSrc[0]) ? source : null;
}

/**
 * `cspHeaders` for one server's settings. The policy for a page sealed with one nonce, the
 * common case, is worked out once and only the nonce put in per response; any other
 * response's policy is built as `cspHeaders` builds it.
 */
export function createCspHeaders(
  settings: SecuritySettings,
): (inline: InlineSources | undefined, extra?: CspAdditions) => [string, string][] {
  if (settings.csp === false) return () => [];
  const template = cspHeaders(settings, {
    scriptSrc: [NONCE_SOURCE_SLOT],
    styleSrc: [NONCE_SOURCE_SLOT],
  }).map(([name, value]): [string, string[]] => [name, value.split(NONCE_SOURCE_SLOT)]);
  return (inline, extra) => {
    const nonce = extra === undefined ? singleNonce(inline) : null;
    if (nonce === null) return cspHeaders(settings, inline, extra);
    return template.map(([name, parts]): [string, string] => [name, parts.join(nonce)]);
  };
}

/** True for a response the CSP covers: an HTML document. */
export function isHtmlResponse(response: Response): boolean {
  return response.headers.get("content-type")?.toLowerCase().includes("text/html") ?? false;
}

/**
 * Sets each header the response does not carry already: one the app set itself, in a
 * route handler or a middleware, stands. A response whose headers are immutable is
 * copied first.
 */
export function _setSecurityHeaders(response: Response, headers: [string, string][]): Response {
  let target = response;
  for (const [name, value] of headers) {
    if (target.headers.has(name)) continue;
    try {
      target.headers.set(name, value);
    } catch {
      target = new Response(target.body, target);
      target.headers.set(name, value);
    }
  }
  return target;
}
