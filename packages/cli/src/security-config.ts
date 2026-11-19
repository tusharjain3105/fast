// PRD-77: the `security` block of fast.config.ts. The validator runs these checks at load,
// after each key's type check; readSecurityConfig fills in the defaults the server sends.

import type {
  FastAutoPatchConfig,
  FastCspConfig,
  FastHstsConfig,
  FastSecurityConfig,
  FastSecurityHeadersConfig,
  FastSecurityJsonConfig,
} from "../../core/src/config";
import {
  CSP_SOURCE_KEYS,
  DEFAULT_BODY_LIMIT,
  DEFAULT_JSON_MAX_DEPTH,
  DEFAULT_JSON_MAX_KEYS,
  DEFAULT_JSON_MAX_STRING_LENGTH,
  PERMISSIONS_FEATURES,
} from "../../core/src/config/keys";
import {
  commonSecurityHeaders,
  type CspAdditions,
  cspHeaders,
  DEFAULT_PERMISSIONS,
  DEFAULT_SECURITY,
  type HeaderSettings,
  type SecuritySettings,
} from "../../core/src/security/headers";
import type { JsonLimits } from "../../core/src/validation/body-guard";
import { editDistance } from "./route-export-warnings";

const SCHEMES = new Set(["https:", "http:", "wss:", "ws:", "data:", "blob:"]);
// data: and blob: in script-src would run whatever code a page is handed.
const SCRIPT_SCHEMES = new Set(["https:"]);
const HASH = /^'sha(?:256|384|512)-[A-Za-z0-9+/_-]+={0,2}'$/;
const HOST =
  /^(?:(?:https?|wss?):\/\/)?(?:\*\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*(?::(?:\d{1,5}|\*))?(?:\/[^\s;,'"]*)?$/;
const BARE_KEYWORDS = new Set(["self", "none", "unsafe-inline", "unsafe-eval", "strict-dynamic"]);

const UNSAFE: Record<string, string> = {
  "'unsafe-inline'": "it would let any injected inline script or style run",
  "'unsafe-eval'": "it would let any string run as code",
  "'unsafe-hashes'": "it would let inline event handlers run",
  "*": "it allows every host",
};

const SOURCE_HINT =
  "use 'self', a scheme such as https:, a host such as https://cdn.example.com, or a 'sha256-...' hash";

function refuse(message: string): never {
  throw new Error(`fast.config.ts: ${message}`);
}

function checkSource(path: string, source: unknown, script: boolean): void {
  if (typeof source !== "string") refuse(`${path} must list strings, not ${String(source)}.`);
  const reason = UNSAFE[source];
  if (reason !== undefined) {
    refuse(
      `${path} cannot contain ${source}: ${reason}. Fast covers its own inline content with nonces and hashes.`,
    );
  }
  if (BARE_KEYWORDS.has(source))
    refuse(`${path} has "${source}": write it in quotes, '${source}'.`);
  if (Object.is(source, "'self'") || HASH.test(source)) return;
  if (SCHEMES.has(source)) {
    if (!script || SCRIPT_SCHEMES.has(source)) return;
    refuse(`${path} cannot contain ${source}: it would run any code it is given.`);
  }
  if (!HOST.test(source)) refuse(`${path} has "${source}", which is not a source: ${SOURCE_HINT}.`);
}

function sourceListCheck(path: string, script: boolean): (value: unknown) => void {
  return (value) => {
    for (const source of value as unknown[]) checkSource(path, source, script);
  };
}

// A path on this origin (never "//host" or "/\\host", which browsers read as another
// host) or an https URL; no quote, backslash or separator that could break the header.
const REPORT_TO = /^(?:\/(?![/\\])|https:\/\/)[^\s;,"'\\]*$/;

function checkReportTo(value: unknown): void {
  const url = value as string;
  if (!REPORT_TO.test(url)) {
    refuse(
      `security.csp.reportTo must be a path on this origin such as "/csp-report" or an https URL, not ${JSON.stringify(url)}.`,
    );
  }
}

function checkMaxAge(value: unknown): void {
  const seconds = value as number;
  if (!Number.isInteger(seconds) || seconds < 0) {
    refuse(`security.headers.hsts.maxAge must be a whole number of seconds, not ${seconds}.`);
  }
}

// The browsers' preload lists take a site only with both; a weaker header there is refused.
function checkPreload(value: unknown): void {
  if (value === false) return;
  const hsts = value as FastHstsConfig;
  if (hsts.preload !== true) return;
  const defaults = DEFAULT_SECURITY.headers as HeaderSettings;
  const fallback = defaults.hsts as Exclude<HeaderSettings["hsts"], false>;
  const maxAge = typeof hsts.maxAge === "number" ? hsts.maxAge : fallback.maxAge;
  if (hsts.includeSubDomains === false || maxAge < 31536000) {
    refuse(
      "security.headers.hsts.preload needs includeSubDomains: true and a maxAge of at least 31536000; preload lists refuse anything less.",
    );
  }
}

function checkPermissions(value: unknown): void {
  if (value === false) return;
  const path = "security.headers.permissionsPolicy";
  for (const [feature, allow] of Object.entries(value as Record<string, unknown>)) {
    if (!(PERMISSIONS_FEATURES as readonly string[]).includes(feature)) {
      const near = PERMISSIONS_FEATURES.find(
        (known) => editDistance(known.toLowerCase(), feature.toLowerCase()) <= 2,
      );
      const hint = near === undefined ? "" : ` Did you mean "${near}"?`;
      refuse(`unknown feature "${path}.${feature}".${hint}`);
    }
    if (!Array.isArray(allow)) {
      refuse(
        `${path}.${feature} must be an array such as [] or ["self"], not ${JSON.stringify(allow)}.`,
      );
    }
    for (const entry of allow as unknown[]) {
      const ok =
        Object.is(entry, "self") ||
        Object.is(entry, "*") ||
        (typeof entry === "string" && /^https?:\/\/[^\s"(),]+$/.test(entry));
      if (!ok) {
        refuse(
          `${path}.${feature} has ${JSON.stringify(entry)}: use "self", "*" or an origin such as "https://example.com".`,
        );
      }
    }
  }
}

function checkBodyLimit(value: unknown): void {
  if (value === false) return;
  const bytes = value as number;
  if (!Number.isInteger(bytes) || bytes < 1) {
    refuse(`security.bodyLimit must be a positive whole number of bytes or false, not ${bytes}.`);
  }
}

function limitCheck(path: string, unit: string): (value: unknown) => void {
  return (value) => {
    if (value === false) return;
    const limit = value as number;
    if (!Number.isInteger(limit) || limit < 1) {
      refuse(`${path} must be a positive whole number of ${unit} or false, not ${limit}.`);
    }
  };
}

/**
 * The checks past each key's type, by key path. The validator runs one after the key's
 * value has the right type.
 */
export const SECURITY_VALUE_CHECKS: Record<string, (value: unknown) => void> = {
  ...Object.fromEntries(
    CSP_SOURCE_KEYS.map(([key]) => [
      `security.csp.${key}`,
      sourceListCheck(`security.csp.${key}`, key === "scriptSrc" || key === "workerSrc"),
    ]),
  ),
  "security.csp.reportTo": checkReportTo,
  "security.headers.hsts.maxAge": checkMaxAge,
  "security.headers.hsts": checkPreload,
  "security.headers.permissionsPolicy": checkPermissions,
  "security.bodyLimit": checkBodyLimit,
  "security.json.maxDepth": limitCheck("security.json.maxDepth", "levels"),
  "security.json.maxKeys": limitCheck("security.json.maxKeys", "keys"),
  "security.json.maxStringLength": limitCheck("security.json.maxStringLength", "characters"),
};

/** `security.hideErrors` of a validated config. `fast dev` never hides an error. */
export function readHideErrors(security: unknown): boolean {
  return (security as FastSecurityConfig | undefined)?.hideErrors ?? true;
}

/** What `security.autoPatch` lets act: a severity's shields, and whether it swaps code. */
export interface AutoPatchSettings {
  critical: boolean;
  high: boolean;
  medium: boolean;
  low: boolean;
  code: boolean;
}

/**
 * `security.autoPatch` of a validated config (PRD-159). Unset is critical shields only; an
 * object keeps critical on unless it says `critical: false`.
 */
export function readAutoPatch(security: unknown): AutoPatchSettings {
  const autoPatch = (security as FastSecurityConfig | undefined)?.autoPatch;
  if (autoPatch === false) {
    return { critical: false, high: false, medium: false, low: false, code: false };
  }
  if (autoPatch === true)
    return { critical: true, high: true, medium: true, low: true, code: true };
  return {
    critical: (autoPatch as FastAutoPatchConfig | undefined)?.critical ?? true,
    high: (autoPatch as FastAutoPatchConfig | undefined)?.high ?? false,
    medium: (autoPatch as FastAutoPatchConfig | undefined)?.medium ?? false,
    low: (autoPatch as FastAutoPatchConfig | undefined)?.low ?? false,
    code: (autoPatch as FastAutoPatchConfig | undefined)?.code ?? false,
  };
}

/** Whether `security.autoPatch` leaves anything to fetch the feed for. */
export function autoPatchEnabled(settings: AutoPatchSettings): boolean {
  return settings.critical || settings.high || settings.medium || settings.low;
}

/** `security.csrf` of a validated config. */
export function readCsrf(security: unknown): boolean {
  return (security as FastSecurityConfig | undefined)?.csrf ?? true;
}

/** `security.bodyLimit` of a validated config: bytes, or false for no cap. */
export function readBodyLimit(security: unknown): number | false {
  return (security as FastSecurityConfig | undefined)?.bodyLimit ?? DEFAULT_BODY_LIMIT;
}

/** `security.json` of a validated config, the defaults filled in. */
export function readJsonLimits(security: unknown): JsonLimits {
  const json = (security as FastSecurityConfig | undefined)?.json;
  return {
    maxDepth: (json as FastSecurityJsonConfig | undefined)?.maxDepth ?? DEFAULT_JSON_MAX_DEPTH,
    maxKeys: (json as FastSecurityJsonConfig | undefined)?.maxKeys ?? DEFAULT_JSON_MAX_KEYS,
    maxStringLength:
      (json as FastSecurityJsonConfig | undefined)?.maxStringLength ??
      DEFAULT_JSON_MAX_STRING_LENGTH,
  };
}

function readHeaders(headers: unknown): HeaderSettings | false {
  if (headers === false) return false;
  const defaults = DEFAULT_SECURITY.headers as HeaderSettings;
  const hsts = (headers as FastSecurityHeadersConfig | undefined)?.hsts;
  const defaultHsts = defaults.hsts as Exclude<HeaderSettings["hsts"], false>;
  const permissions = (headers as FastSecurityHeadersConfig | undefined)?.permissionsPolicy;
  return {
    hsts:
      hsts === false
        ? false
        : {
            maxAge: (hsts as FastHstsConfig | undefined)?.maxAge ?? defaultHsts.maxAge,
            includeSubDomains:
              (hsts as FastHstsConfig | undefined)?.includeSubDomains ??
              defaultHsts.includeSubDomains,
            preload: (hsts as FastHstsConfig | undefined)?.preload ?? defaultHsts.preload,
          },
    contentTypeOptions:
      (headers as FastSecurityHeadersConfig | undefined)?.contentTypeOptions ??
      defaults.contentTypeOptions,
    referrerPolicy:
      (headers as FastSecurityHeadersConfig | undefined)?.referrerPolicy ?? defaults.referrerPolicy,
    permissionsPolicy:
      permissions === false ? false : { ...DEFAULT_PERMISSIONS, ...(permissions ?? {}) },
    crossOriginOpenerPolicy:
      (headers as FastSecurityHeadersConfig | undefined)?.crossOriginOpenerPolicy ??
      defaults.crossOriginOpenerPolicy,
    crossOriginResourcePolicy:
      (headers as FastSecurityHeadersConfig | undefined)?.crossOriginResourcePolicy ??
      defaults.crossOriginResourcePolicy,
  };
}

/** The `security` block of a validated config, every default filled in. */
export function readSecurityConfig(security: unknown): SecuritySettings {
  const csp = (security as FastSecurityConfig | undefined)?.csp;
  const headers = readHeaders((security as FastSecurityConfig | undefined)?.headers);
  if (csp === false) return { csp: false, headers };
  const additions: CspAdditions = {
    defaultSrc: (csp as FastCspConfig | undefined)?.defaultSrc,
    scriptSrc: (csp as FastCspConfig | undefined)?.scriptSrc,
    styleSrc: (csp as FastCspConfig | undefined)?.styleSrc,
    imgSrc: (csp as FastCspConfig | undefined)?.imgSrc,
    fontSrc: (csp as FastCspConfig | undefined)?.fontSrc,
    connectSrc: (csp as FastCspConfig | undefined)?.connectSrc,
    mediaSrc: (csp as FastCspConfig | undefined)?.mediaSrc,
    frameSrc: (csp as FastCspConfig | undefined)?.frameSrc,
    workerSrc: (csp as FastCspConfig | undefined)?.workerSrc,
    manifestSrc: (csp as FastCspConfig | undefined)?.manifestSrc,
    formAction: (csp as FastCspConfig | undefined)?.formAction,
    frameAncestors: (csp as FastCspConfig | undefined)?.frameAncestors,
    baseUri: (csp as FastCspConfig | undefined)?.baseUri,
  };
  return {
    csp: {
      additions,
      reportOnly: (csp as FastCspConfig | undefined)?.reportOnly ?? false,
      styleAttributes: (csp as FastCspConfig | undefined)?.styleAttributes ?? true,
      reportTo: (csp as FastCspConfig | undefined)?.reportTo,
    },
    headers,
  };
}

/** The origins `csp.scriptSrc` lists, whose `<script src>` in app JSX gets the page's trust. */
export function appScriptSources(settings: SecuritySettings): readonly string[] {
  return settings.csp === false ? [] : (settings.csp.additions.scriptSrc ?? []);
}

// Stands in for the response's nonce or hashes, which differ per response.
const INLINE_PLACEHOLDER = "<nonce or hashes>";

/** The headers `fast start` sends, for `fast config`: one "Name: value" line each. */
export function formatSecurityHeaders(settings: SecuritySettings): string {
  const inline = { scriptSrc: [INLINE_PLACEHOLDER], styleSrc: [INLINE_PLACEHOLDER] };
  const lines = [...cspHeaders(settings, inline), ...commonSecurityHeaders(settings, true)].map(
    ([name, value]) => `${name}: ${value}`,
  );
  return lines.length === 0 ? "none" : lines.join("\n");
}
