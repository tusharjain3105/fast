// PRD-159 FR4: shields. Data-only request rules from the verified advisory feed, compiled once
// per feed and checked at the request boundary, ahead of routing and any app middleware.
//
// Matching a path: a request matches when any reading of its path does. The readings are the
// path as received and the path percent-decoded once, twice and three times (double and triple
// encoding), each with duplicate slashes collapsed, `.` and `..` resolved, `;params` dropped
// from each segment, a trailing slash removed, and compared without case. So `//admin`,
// `/%61dmin`, `/admin/.`, `/./admin`, `/admin;x`, `/admin/` and `/ADMIN` all match `/admin`.
// It errs toward blocking: a shield never fails to match a path the router would route to its
// pattern, and may also match a few that the router would not.

import type { Advisory, AdvisoryFeed, AdvisorySeverity, ShieldMatch, ShieldRule } from "./feed";

export interface ActiveShield {
  advisoryId: string;
  severity: AdvisorySeverity;
  /** Its position among the advisory's shields, for a stable label. */
  index: number;
  rule: ShieldRule;
}

export interface ShieldVersions {
  /** Package name to installed version. */
  installed: Readonly<Record<string, string>>;
  /** Package name to the patch version running, when patched. */
  running?: Readonly<Record<string, string>>;
  /** The severities `security.autoPatch` enables. Shields need no `code: true`. */
  severities: ReadonlySet<AdvisorySeverity>;
}

function reached(version: string | undefined, fixed: string): boolean {
  return version !== undefined && Bun.semver.order(version, fixed) >= 0;
}

function affects(advisory: Advisory, versions: ShieldVersions): boolean {
  const installed = versions.installed[advisory.package];
  const running = versions.running?.[advisory.package];
  // Retired once either the installed or the running version has the fix.
  if (reached(installed, advisory.fixed) || reached(running, advisory.fixed)) return false;
  const current = running ?? installed;
  return current !== undefined && Bun.semver.satisfies(current, advisory.affected);
}

/** The shields the feed asks for that apply to this server. */
export function activeShields(feed: AdvisoryFeed | null, versions: ShieldVersions): ActiveShield[] {
  if (feed === null) return [];
  const active: ActiveShield[] = [];
  for (const advisory of feed.advisories) {
    if (!versions.severities.has(advisory.severity)) continue;
    if (advisory.shields === undefined || !affects(advisory, versions)) continue;
    advisory.shields.forEach((rule, index) => {
      active.push({ advisoryId: advisory.id, severity: advisory.severity, index, rule });
    });
  }
  return active;
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

function canonical(path: string): string {
  const out: string[] = [];
  for (const raw of path.split("/")) {
    const semicolon = raw.indexOf(";");
    const segment = (semicolon === -1 ? raw : raw.slice(0, semicolon)).toLowerCase();
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return `/${out.join("/")}`;
}

// Nothing to normalize: no escape, no empty or dot segment, no parameter, no capital, no
// trailing slash. Most requests, which then cost no allocation.
const PLAIN_PATH = /^(?:\/[a-z0-9_~!$&'()*+,=:@-][a-z0-9_.~!$&'()*+,=:@-]*)*\/?$/;

/** Every reading of a pathname a shield's path is matched against. */
export function pathReadings(pathname: string): string[] {
  if (PLAIN_PATH.test(pathname) && !pathname.includes("/.")) {
    return [pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname];
  }
  const readings = [canonical(pathname)];
  let current = pathname;
  for (let depth = 0; depth < 3 && current.includes("%"); depth++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      // A malformed escape: decode what can be, so `%ZZ/%61dmin` still reads as `/admin`.
      decoded = current.replace(/%[0-9a-fA-F]{2}/g, (escape) =>
        String.fromCharCode(Number.parseInt(escape.slice(1), 16)),
      );
    }
    if (decoded === current) break;
    current = decoded.replace(/\\/g, "/");
    const reading = canonical(current);
    if (!readings.includes(reading)) readings.push(reading);
  }
  return readings;
}

// `*` within one segment matches any run of characters; linear with a backtrack point.
function segmentMatches(pattern: string, text: string): boolean {
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === "*") {
      star = p++;
      mark = t;
    } else if (p < pattern.length && pattern[p] === text[t]) {
      p++;
      t++;
    } else if (star !== -1) {
      p = star + 1;
      t = ++mark;
    } else {
      return false;
    }
  }
  while (p < pattern.length && pattern[p] === "*") p++;
  return p === pattern.length;
}

/** A compiled glob: `*` matches within a segment, `**` any number of whole segments. */
export function compileGlob(glob: string): (path: string) => boolean {
  const segments = canonical(glob).split("/").filter(Boolean);
  if (!segments.includes("**")) {
    // No `**`: segment for segment, with no memo to allocate.
    const literal = segments.every((segment) => !segment.includes("*"));
    const joined = `/${segments.join("/")}`;
    return (path: string): boolean => {
      if (literal) return path === joined;
      const parts = path.split("/").filter(Boolean);
      if (parts.length !== segments.length) return false;
      for (let i = 0; i < parts.length; i++) {
        if (!segmentMatches(segments[i] ?? "", parts[i] ?? "")) return false;
      }
      return true;
    };
  }
  return (path: string): boolean => {
    const parts = path.split("/").filter(Boolean);
    // memo[i][j]: segments from i match parts from j. Bounded by the feed's 512-char paths.
    const memo = new Map<number, boolean>();
    const match = (i: number, j: number): boolean => {
      const key = i * 4096 + j;
      const known = memo.get(key);
      if (known !== undefined) return known;
      let result: boolean;
      if (i === segments.length) result = j === parts.length;
      else if (segments[i] === "**")
        result = match(i + 1, j) || (j < parts.length && match(i, j + 1));
      else
        result =
          j < parts.length &&
          segmentMatches(segments[i] ?? "", parts[j] ?? "") &&
          match(i + 1, j + 1);
      memo.set(key, result);
      return result;
    };
    return match(0, 0);
  };
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/** What the request boundary gives a shield to look at, read lazily. */
export interface ShieldRequest {
  method: string;
  /** The URL's pathname, as the URL parser left it. */
  pathname(): string;
  headers: Headers;
  /** Whether the query has this key, decoded as URLSearchParams decodes it. */
  queryHas(key: string): boolean;
}

type Test = (request: ShieldRequest, readings: () => string[]) => boolean;

function headerValues(headers: Headers, name: string): string[] | null {
  const joined = headers.get(name);
  if (joined === null) return null;
  // Duplicate headers arrive joined with ", ": each value is checked, and the whole.
  return [joined, ...joined.split(",").map((value) => value.trim())];
}

function mediaType(headers: Headers): string {
  return (headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function compileMatch(match: ShieldMatch): { test: Test; bodyLargerThan: number | null } {
  const tests: Test[] = [];
  if (match.method !== undefined) {
    const methods = new Set(match.method.map((method) => method.toUpperCase()));
    tests.push((request) => methods.has(request.method.toUpperCase()));
  }
  if (match.header !== undefined) {
    const { name, present, equals, prefix } = match.header;
    const wantEquals = equals?.toLowerCase();
    const wantPrefix = prefix?.toLowerCase();
    tests.push((request) => {
      const values = headerValues(request.headers, name);
      if (present === false) return values === null;
      if (values === null) return false;
      if (wantEquals !== undefined && !values.some((value) => value.toLowerCase() === wantEquals)) {
        return false;
      }
      if (
        wantPrefix !== undefined &&
        !values.some((value) => value.toLowerCase().startsWith(wantPrefix))
      ) {
        return false;
      }
      return true;
    });
  }
  if (match.contentType !== undefined) {
    const wanted = match.contentType.toLowerCase();
    const family = wanted.endsWith("/*") ? wanted.slice(0, -1) : null;
    tests.push((request) => {
      const type = mediaType(request.headers);
      return family === null ? type === wanted : type.startsWith(family);
    });
  }
  if (match.query !== undefined) {
    const key = match.query;
    tests.push((request) => request.queryHas(key));
  }
  // The path last: it is the costliest to read.
  if (match.path !== undefined) {
    const glob = compileGlob(match.path);
    tests.push((_request, readings) => readings().some(glob));
  }
  return {
    test: (request, readings) => {
      for (const test of tests) if (!test(request, readings)) return false;
      return true;
    },
    bodyLargerThan: match.bodyLargerThan ?? null,
  };
}

export interface CompiledShield {
  label: string;
  advisoryId: string;
  severity: AdvisorySeverity;
  action: ShieldRule["action"];
  status: 400 | 403;
  header: string | null;
  /** Every matcher but body size. */
  test: Test;
  bodyLargerThan: number | null;
  hits: number;
}

export function compileShields(active: readonly ActiveShield[]): CompiledShield[] {
  return active.map((shield) => {
    const { test, bodyLargerThan } = compileMatch(shield.rule.match);
    return {
      label: `${shield.advisoryId}#${shield.index + 1}`,
      advisoryId: shield.advisoryId,
      severity: shield.severity,
      action: shield.rule.action,
      status: shield.rule.status ?? 400,
      header: shield.rule.header ?? null,
      test,
      bodyLargerThan,
      hits: 0,
    };
  });
}

/** What a shield decided about one request, before any body is read. */
export type ShieldDecision =
  | { kind: "pass" }
  | { kind: "reject"; shield: CompiledShield }
  /** A body-size shield matched everything else and the body has no usable length. */
  | { kind: "count-body"; shield: CompiledShield; limit: number };

const DECIMAL = /^\d+$/;

/**
 * Runs every shield on the request: strips the headers strip shields name (from the request
 * itself), and returns the first rejection, or a body to count, or pass.
 */
export function decide(
  shields: readonly CompiledShield[],
  request: ShieldRequest,
  stripped?: (shield: CompiledShield) => void,
): ShieldDecision {
  let readingsCache: string[] | null = null;
  const readings = (): string[] => {
    readingsCache ??= pathReadings(request.pathname());
    return readingsCache;
  };
  let pendingBody: ShieldDecision | null = null;
  for (const shield of shields) {
    if (!shield.test(request, readings)) continue;
    if (shield.bodyLargerThan !== null) {
      const declared = request.headers.get("content-length");
      if (declared !== null && DECIMAL.test(declared)) {
        if (Number(declared) <= shield.bodyLargerThan) continue;
      } else {
        // No plain length: counted as it streams, unless the request has no body at all.
        if (request.method === "GET" || request.method === "HEAD") continue;
        if (declared === null && !request.headers.has("transfer-encoding")) continue;
        pendingBody ??= { kind: "count-body", shield, limit: shield.bodyLargerThan };
        continue;
      }
    }
    if (shield.action === "reject") return { kind: "reject", shield };
    if (shield.header !== null && request.headers.has(shield.header)) {
      request.headers.delete(shield.header);
      stripped?.(shield);
    }
  }
  return pendingBody ?? { kind: "pass" };
}
