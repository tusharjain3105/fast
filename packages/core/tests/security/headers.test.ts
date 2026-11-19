import { describe, expect, it } from "bun:test";

import { CSP_SOURCE_KEYS } from "../../src/config/keys";
import {
  _setSecurityHeaders,
  buildCsp,
  commonSecurityHeaders,
  createCspHeaders,
  cspHeaders,
  type CspSettings,
  DEFAULT_SECURITY,
  type HeaderSettings,
  isHtmlResponse,
  type SecuritySettings,
} from "../../src/security/headers";

// PRD-77 FR3 and FR4: the policy and header set Fast sends, and the config only adding to it.

const CSP = DEFAULT_SECURITY.csp as CspSettings;
const HEADERS = DEFAULT_SECURITY.headers as HeaderSettings;
const NONCE = { scriptSrc: ["'nonce-abc'"], styleSrc: ["'nonce-abc'"] };
const HASHES = { scriptSrc: ["'sha256-s1'", "'sha256-s2'"], styleSrc: ["'sha256-c1'"] };

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split("; ").map((part) => {
      const space = part.indexOf(" ");
      return [part.slice(0, space), part.slice(space + 1)];
    }),
  );
}

// The directives two policies differ on, by name.
function changed(a: string, b: string): string[] {
  const [left, right] = [directives(a), directives(b)];
  const names = new Set([...left.keys(), ...right.keys()]);
  return [...names].filter((name) => left.get(name) !== right.get(name));
}

function withCsp(csp: Partial<CspSettings>): CspSettings {
  return { ...CSP, ...csp };
}

function withHeaders(headers: Partial<HeaderSettings>): SecuritySettings {
  return { ...DEFAULT_SECURITY, headers: { ...HEADERS, ...headers } };
}

// ---------------------------------------------------------------------------
// Task 3: the strict default policy
// ---------------------------------------------------------------------------
describe("buildCsp(): the default policy", () => {
  it("a nonce page: strict-dynamic script-src, nonced style-src, style attributes allowed", () => {
    expect(buildCsp(CSP, NONCE)).toBe(
      "default-src 'self'; " +
        "script-src 'nonce-abc' 'strict-dynamic' 'self' https:; " +
        "style-src 'self' 'nonce-abc'; " +
        "style-src-attr 'unsafe-inline'; " +
        "img-src 'self' data: blob:; " +
        "font-src 'self'; " +
        "connect-src 'self'; " +
        "worker-src 'self'; " +
        "base-uri 'self'; " +
        "form-action 'self'; " +
        "frame-ancestors 'none'; " +
        "object-src 'none'",
    );
  });

  it("a hashed page lists each hash in its directive", () => {
    const policy = directives(buildCsp(CSP, HASHES));
    expect(policy.get("script-src")).toBe("'sha256-s1' 'sha256-s2' 'strict-dynamic' 'self' https:");
    expect(policy.get("style-src")).toBe("'self' 'sha256-c1'");
  });

  it("a response with no inline content of Fast's: no script is trusted by nonce or hash", () => {
    expect(directives(buildCsp(CSP, undefined)).get("script-src")).toBe(
      "'strict-dynamic' 'self' https:",
    );
  });

  it("never allows inline script or eval", () => {
    const policy = buildCsp(CSP, NONCE);
    expect(directives(policy).get("script-src")).not.toContain("unsafe");
    expect(policy).not.toContain("unsafe-eval");
  });
});

// ---------------------------------------------------------------------------
// Task 3: additive relaxation
// ---------------------------------------------------------------------------
describe("buildCsp(): a config adds, never replaces", () => {
  it("one origin in scriptSrc changes script-src only, appended to the baseline", () => {
    const base = buildCsp(CSP, NONCE);
    const relaxed = buildCsp(
      withCsp({ additions: { scriptSrc: ["https://cdn.example.com"] } }),
      NONCE,
    );
    expect(changed(base, relaxed)).toEqual(["script-src"]);
    expect(directives(relaxed).get("script-src")).toBe(
      `${directives(base).get("script-src")} https://cdn.example.com`,
    );
  });

  it("each source key changes its own directive only", () => {
    const base = buildCsp(CSP, NONCE);
    for (const [key, directive] of CSP_SOURCE_KEYS) {
      const relaxed = buildCsp(withCsp({ additions: { [key]: ["https://x.example"] } }), NONCE);
      expect(changed(base, relaxed)).toEqual([directive]);
      expect(directives(relaxed).get(directive)).toEndWith("https://x.example");
    }
  });

  it("a directive left to default-src starts from what default-src allows", () => {
    const policy = directives(
      buildCsp(
        withCsp({
          additions: { defaultSrc: ["https://a.example"], mediaSrc: ["https://m.example"] },
        }),
        NONCE,
      ),
    );
    expect(policy.get("default-src")).toBe("'self' https://a.example");
    expect(policy.get("media-src")).toBe("'self' https://a.example https://m.example");
  });

  it("frameAncestors replaces 'none', which cannot stand beside a source", () => {
    const policy = directives(
      buildCsp(withCsp({ additions: { frameAncestors: ["'self'"] } }), NONCE),
    );
    expect(policy.get("frame-ancestors")).toBe("'self'");
  });

  it("dev additions go on top of the config's, each source once", () => {
    const policy = directives(
      buildCsp(withCsp({ additions: { connectSrc: ["wss://rt.example"] } }), NONCE, {
        connectSrc: ["ws://localhost:3000", "wss://rt.example"],
      }),
    );
    expect(policy.get("connect-src")).toBe("'self' wss://rt.example ws://localhost:3000");
  });
});

// ---------------------------------------------------------------------------
// Task 3: styleAttributes, reportOnly, reportTo
// ---------------------------------------------------------------------------
describe("cspHeaders(): the named settings", () => {
  it("styleAttributes: false drops style-src-attr, so attributes fall under style-src", () => {
    const strict = buildCsp(withCsp({ styleAttributes: false }), NONCE);
    expect(changed(buildCsp(CSP, NONCE), strict)).toEqual(["style-src-attr"]);
    expect(strict).not.toContain("unsafe-inline");
  });

  it("reportOnly: the same policy as Content-Security-Policy-Report-Only", () => {
    const settings = { ...DEFAULT_SECURITY, csp: withCsp({ reportOnly: true }) };
    const [[name, value] = ["", ""]] = cspHeaders(settings, NONCE);
    expect(name).toBe("Content-Security-Policy-Report-Only");
    expect(value).toBe(buildCsp(CSP, NONCE));
    expect(cspHeaders(DEFAULT_SECURITY, NONCE)[0]?.[0]).toBe("Content-Security-Policy");
  });

  it("reportTo: report-uri and report-to, with the endpoint named in Reporting-Endpoints", () => {
    const settings = { ...DEFAULT_SECURITY, csp: withCsp({ reportTo: "/csp-report" }) };
    const headers = new Map(cspHeaders(settings, NONCE));
    const policy = directives(headers.get("Content-Security-Policy") ?? "");
    expect(policy.get("report-uri")).toBe("/csp-report");
    expect(policy.get("report-to")).toBe("fast-csp");
    expect(headers.get("Reporting-Endpoints")).toBe('fast-csp="/csp-report"');
    expect(new Map(cspHeaders(DEFAULT_SECURITY, NONCE)).has("Reporting-Endpoints")).toBe(false);
  });

  it("csp: false sends no policy", () => {
    expect(cspHeaders({ ...DEFAULT_SECURITY, csp: false }, NONCE)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 3: the other headers
// ---------------------------------------------------------------------------
describe("commonSecurityHeaders(): the header set", () => {
  it("production: HSTS and every other header", () => {
    expect(commonSecurityHeaders(DEFAULT_SECURITY, true)).toEqual([
      ["Strict-Transport-Security", "max-age=31536000; includeSubDomains"],
      ["X-Content-Type-Options", "nosniff"],
      ["Referrer-Policy", "strict-origin-when-cross-origin"],
      ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()"],
      ["Cross-Origin-Opener-Policy", "same-origin"],
      ["Cross-Origin-Resource-Policy", "same-origin"],
    ]);
  });

  it("development: no HSTS, which over plain http would lock localhost out", () => {
    const names = commonSecurityHeaders(DEFAULT_SECURITY, false).map(([name]) => name);
    expect(names).not.toContain("Strict-Transport-Security");
    expect(names).toHaveLength(5);
  });

  it("each header set to false is left out, and the rest stay", () => {
    const off: [keyof HeaderSettings, string][] = [
      ["hsts", "Strict-Transport-Security"],
      ["contentTypeOptions", "X-Content-Type-Options"],
      ["referrerPolicy", "Referrer-Policy"],
      ["permissionsPolicy", "Permissions-Policy"],
      ["crossOriginOpenerPolicy", "Cross-Origin-Opener-Policy"],
      ["crossOriginResourcePolicy", "Cross-Origin-Resource-Policy"],
    ];
    for (const [key, header] of off) {
      const names = commonSecurityHeaders(withHeaders({ [key]: false }), true).map(([n]) => n);
      expect(names).not.toContain(header);
      expect(names).toHaveLength(5);
    }
  });

  it("headers: false sends none of them", () => {
    expect(commonSecurityHeaders({ ...DEFAULT_SECURITY, headers: false }, true)).toEqual([]);
  });

  it("HSTS options: max-age, includeSubDomains and preload", () => {
    const hsts = { maxAge: 600, includeSubDomains: false, preload: true };
    expect(commonSecurityHeaders(withHeaders({ hsts }), true)[0]).toEqual([
      "Strict-Transport-Security",
      "max-age=600; preload",
    ]);
  });

  it("Permissions-Policy: a feature merged over the default, origins quoted, * bare", () => {
    const permissionsPolicy = {
      camera: ["self"],
      microphone: [],
      geolocation: [],
      payment: [],
      displayCapture: ["self", "https://a.example"],
      fullscreen: ["*"],
    };
    const header = new Map(commonSecurityHeaders(withHeaders({ permissionsPolicy }), true));
    expect(header.get("Permissions-Policy")).toBe(
      'camera=(self), microphone=(), geolocation=(), payment=(), display-capture=(self "https://a.example"), fullscreen=*',
    );
  });

  it("literal values: a referrer policy and opener policy as set", () => {
    const header = new Map(
      commonSecurityHeaders(
        withHeaders({ referrerPolicy: "no-referrer", crossOriginOpenerPolicy: "unsafe-none" }),
        false,
      ),
    );
    expect(header.get("Referrer-Policy")).toBe("no-referrer");
    expect(header.get("Cross-Origin-Opener-Policy")).toBe("unsafe-none");
  });
});

describe("_setSecurityHeaders(): onto a response", () => {
  it("sets each header, leaving one the app set itself", () => {
    const response = new Response("x", { headers: { "Referrer-Policy": "no-referrer" } });
    const out = _setSecurityHeaders(response, [
      ["Referrer-Policy", "strict-origin"],
      ["X-Content-Type-Options", "nosniff"],
    ]);
    expect(out.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(out.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("copies a response whose headers cannot change, keeping status and body", async () => {
    const original = Response.redirect("http://localhost/a", 302);
    const out = _setSecurityHeaders(original, [["X-Content-Type-Options", "nosniff"]]);
    expect(out.status).toBe(302);
    expect(out.headers.get("location")).toBe("http://localhost/a");
    expect(out.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("isHtmlResponse(): by Content-Type", () => {
    expect(isHtmlResponse(new Response("x", { headers: { "Content-Type": "text/html" } }))).toBe(
      true,
    );
    expect(
      isHtmlResponse(
        new Response("x", { headers: { "content-type": "text/html; charset=utf-8" } }),
      ),
    ).toBe(true);
    expect(isHtmlResponse(Response.json({}))).toBe(false);
    expect(isHtmlResponse(new Response(null))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PRD-153: the one-nonce policy worked out once
// ---------------------------------------------------------------------------

describe("createCspHeaders(): cspHeaders with the one-nonce policy made once", () => {
  const variants: SecuritySettings[] = [
    DEFAULT_SECURITY,
    {
      ...DEFAULT_SECURITY,
      csp: {
        ...CSP,
        additions: {
          scriptSrc: ["https://cdn.example.com"],
          styleSrc: ["https://fonts.example.com"],
          connectSrc: ["wss://live.example.com"],
          frameSrc: ["https://player.example.com"],
          frameAncestors: ["https://host.example.com"],
        },
      },
    },
    { ...DEFAULT_SECURITY, csp: { ...CSP, reportOnly: true, reportTo: "/csp-report" } },
    { ...DEFAULT_SECURITY, csp: { ...CSP, styleAttributes: false } },
  ];
  const nonce = (value: string): { scriptSrc: string[]; styleSrc: string[] } => ({
    scriptSrc: [`'nonce-${value}'`],
    styleSrc: [`'nonce-${value}'`],
  });

  it("a page with one nonce: the same headers as cspHeaders, for each nonce", () => {
    for (const settings of variants) {
      const headersFor = createCspHeaders(settings);
      for (const value of ["abc", "Q736pYcXJkCEHe56vXYflA==", "$&$'"]) {
        expect(headersFor(nonce(value))).toEqual(cspHeaders(settings, nonce(value)));
      }
    }
  });

  it("hashes, two nonces, none, or dev additions: built as cspHeaders builds them", () => {
    const mixed = { scriptSrc: ["'nonce-a'"], styleSrc: ["'nonce-b'"] };
    const two = { scriptSrc: ["'nonce-a'", "'nonce-b'"], styleSrc: ["'nonce-a'"] };
    const extra = { connectSrc: ["ws://localhost:3000"] };
    for (const settings of variants) {
      const headersFor = createCspHeaders(settings);
      for (const inline of [HASHES, mixed, two, undefined]) {
        expect(headersFor(inline)).toEqual(cspHeaders(settings, inline));
      }
      expect(headersFor(nonce("abc"), extra)).toEqual(cspHeaders(settings, nonce("abc"), extra));
    }
  });

  it("csp: false sends no policy", () => {
    const off = { ...DEFAULT_SECURITY, csp: false as const };
    expect(createCspHeaders(off)(NONCE)).toEqual([]);
  });
});
