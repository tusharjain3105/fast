import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { INLINE_SOURCES_FILE } from "../src/build";
import { isInvalidConfig, validateFastConfig } from "../src/config";
import { withoutDevTags } from "./helpers/dev-tags";
import { uncovered } from "./helpers/inline-blocks";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-77 FR3 and FR4: the security headers and CSP fast dev and fast start send, and the
// typed `security` config that adds to them, turns them off, and is refused when wrong.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const COMMON = [
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
];

const PAGES: Record<string, string> = {
  "routes/_layout.tsx": `export default function Layout({ children }) { return <div style={{ padding: "1rem" }}>{children}</div>; }\n`,
  // Declared: live and plain stand for ssr pages; a pure page is static by default.
  "routes/live.tsx":
    `import { state } from "@fast/core";\n` +
    `export const renderMode = "ssr";\n` +
    `export default function Live() { const n = state(0); return <button onClick={() => n.value++}>{n.value}</button>; }\n`,
  "routes/plain.tsx": `export const renderMode = "ssr";\nexport default function Plain() { return <main><p>plain</p></main>; }\n`,
  "routes/spa.tsx":
    `export const renderMode = "client";\n` +
    `export default function Spa() { return <main><p>spa</p></main>; }\n`,
  "routes/still.tsx":
    `export const renderMode = "static";\n` +
    `export default function Still() { return <main><p>still</p></main>; }\n`,
  "routes/fresh.tsx":
    `export const renderMode = "isr";\n` +
    `export const revalidate = 60;\n` +
    `export default function Fresh() { return <main><p>fresh</p></main>; }\n`,
  "routes/partial.tsx":
    `import { Dynamic } from "@fast/core";\n` +
    `export const renderMode = "ppr";\n` +
    `export default function Partial() { return <main><Dynamic fallback={<i>wait</i>}><b>hole</b></Dynamic></main>; }\n`,
  "routes/api/data.ts": `export function GET() { return Response.json({ ok: true }); }\n`,
  "routes/own-header.ts": `export function GET() { return new Response("<p>own</p>", { headers: { "Content-Type": "text/html", "Referrer-Policy": "no-referrer" } }); }\n`,
  "public/robots.txt": "User-agent: *\n",
  "routes/events.ts":
    `import { sse } from "@fast/core/server";\n` +
    `export const GET = sse((emit) => { emit("hi", { ok: true }); return () => {}; });\n`,
  "routes/guarded.ts":
    `import { defineSocket, error } from "@fast/core";\n` +
    `export const socket = defineSocket({ upgrade() { throw error(401, "Sign in first"); } });\n`,
};

// A middleware that copies every response it covers, which drops what Fast attached to it.
const COPYING_MIDDLEWARE = {
  "routes/copied/_middleware.ts":
    `export default async function copy(ctx, next) {\n` +
    `  const res = await next();\n` +
    `  return new Response(res.body, res);\n` +
    `}\n`,
  "routes/copied/index.tsx":
    `import { state } from "@fast/core";\n` +
    `export default function Copied() { const n = state(0); return <button onClick={() => n.value++}>{n.value}</button>; }\n`,
};

let root = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-security-")));
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

function writeApp(name: string, options: { middleware: boolean; config?: string }): string {
  const dir = join(root, name);
  const write = (rel: string, body: string): void => {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(PAGES)) write(rel, body);
  if (options.middleware) {
    for (const [rel, body] of Object.entries(COPYING_MIDDLEWARE)) write(rel, body);
  }
  if (options.config !== undefined) write("fast.config.ts", options.config);
  return dir;
}

function build(dir: string): void {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
}

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(dir: string, command: "start" | "dev"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const read = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    for await (const chunk of stream) out += decoder.decode(chunk);
  };
  const reading = Promise.all([read(proc.stdout), read(proc.stderr)]);
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 15_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, output: () => out, stop };
}

interface Page {
  headers: Headers;
  html: string;
  policy: Map<string, string[]>;
}

function parsePolicy(value: string | null): Map<string, string[]> {
  const policy = new Map<string, string[]>();
  for (const part of (value ?? "").split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name !== undefined && name !== "") policy.set(name, sources);
  }
  return policy;
}

async function get(origin: string, path: string, status = 200): Promise<Page> {
  const response = await fetch(origin + path);
  expect(response.status).toBe(status);
  return {
    headers: response.headers,
    html: withoutDevTags(await response.text()),
    policy: parsePolicy(response.headers.get("content-security-policy")),
  };
}

// The policy's sources cover every script and style in the document.
function expectCovered(page: Page): void {
  expect(page.headers.get("content-security-policy")).not.toBeNull();
  const sources = {
    scriptSrc: page.policy.get("script-src") ?? [],
    styleSrc: page.policy.get("style-src") ?? [],
  };
  expect(uncovered(page.html, sources)).toEqual([]);
}

function expectCommon(headers: Headers, production: boolean): void {
  for (const name of COMMON) expect(headers.get(name)).not.toBeNull();
  expect(headers.get("x-content-type-options")).toBe("nosniff");
  expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(headers.get("permissions-policy")).toBe(
    "camera=(), microphone=(), geolocation=(), payment=()",
  );
  expect(headers.get("cross-origin-opener-policy")).toBe("same-origin");
  expect(headers.get("cross-origin-resource-policy")).toBe("same-origin");
  expect(headers.get("strict-transport-security")).toBe(
    production ? "max-age=31536000; includeSubDomains" : null,
  );
}

function expectStrict(page: Page): void {
  const script = page.policy.get("script-src") ?? [];
  expect(script).toContain("'strict-dynamic'");
  expect(script.join(" ")).not.toContain("unsafe");
  expect(page.policy.get("object-src")).toEqual(["'none'"]);
  expect(page.policy.get("frame-ancestors")).toEqual(["'none'"]);
  expect(page.policy.get("base-uri")).toEqual(["'self'"]);
  expect(page.policy.get("style-src-attr")).toEqual(["'unsafe-inline'"]);
}

// The policy with each response's nonce and the dev server's port taken out, to compare two.
function normalized(value: string | null): string {
  return (value ?? "").replace(/'nonce-[^']+'/g, "'nonce'").replace(/localhost:\d+/g, "localhost");
}

const PAGE_PATHS = ["/live", "/plain", "/spa", "/still", "/fresh", "/partial"];

// An SSE stream, a refused WebSocket upgrade and an RPC answer: none is HTML, all are headed.
async function expectStreamsAndRpc(origin: string, production: boolean): Promise<void> {
  const controller = new AbortController();
  const events = await fetch(`${origin}/events`, { signal: controller.signal });
  expect(events.headers.get("content-type")).toContain("text/event-stream");
  expectCommon(events.headers, production);
  expect(events.headers.get("content-security-policy")).toBeNull();
  controller.abort();

  const refused = await fetch(`${origin}/guarded`, {
    headers: {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
    },
  });
  expect(refused.status).toBe(401);
  expectCommon(refused.headers, production);

  const rpc = await fetch(`${origin}/__fast/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "nope", args: [] }),
  });
  expect(rpc.status).toBe(400);
  expectCommon(rpc.headers, production);
}

// ---------------------------------------------------------------------------
// Task 3: the default header set, fast dev and fast start
// ---------------------------------------------------------------------------
describe("fast dev and fast start: the default headers", () => {
  let dir = "";
  beforeAll(() => {
    dir = writeApp("defaults", { middleware: true });
  });

  it("fast dev: a covering strict CSP on each page, the other headers everywhere, no HSTS", async () => {
    const dev = await serve(dir, "dev");
    try {
      for (const path of PAGE_PATHS) {
        const page = await get(dev.origin, path);
        expectCovered(page);
        expectStrict(page);
        expectCommon(page.headers, false);
        // The HMR socket on this host, added in dev only.
        expect(page.policy.get("connect-src")).toEqual([
          "'self'",
          dev.origin.replace("http", "ws"),
        ]);
      }
      for (const path of ["/api/data", "/robots.txt"]) {
        const other = await get(dev.origin, path);
        expect(other.headers.get("content-security-policy")).toBeNull();
        expectCommon(other.headers, false);
      }
      expectCommon((await get(dev.origin, "/nope", 404)).headers, false);
      await expectStreamsAndRpc(dev.origin, false);
    } finally {
      await dev.stop();
    }
  }, 60_000);

  it("fast dev: a middleware that copies the response keeps the page's nonce in the policy", async () => {
    const dev = await serve(dir, "dev");
    try {
      const page = await get(dev.origin, "/copied");
      expectCovered(page);
      expect((page.policy.get("script-src") ?? [])[0]).toMatch(/^'nonce-/);
    } finally {
      await dev.stop();
    }
  }, 60_000);

  it("fast dev: Studio's page carries the policy, with the fonts it loads", async () => {
    const dev = await serve(dir, "dev");
    try {
      const studio = await get(dev.origin, "/__studio");
      expectCovered(studio);
      expectCommon(studio.headers, false);
      expect(studio.policy.get("style-src")).toContain("https://fonts.googleapis.com");
      expect(studio.policy.get("font-src")).toContain("https://fonts.gstatic.com");
      // Only Studio's page gets them.
      const page = await get(dev.origin, "/live");
      expect(page.policy.get("style-src")).not.toContain("https://fonts.googleapis.com");
    } finally {
      await dev.stop();
    }
  }, 60_000);

  it("a header the app set itself stands", async () => {
    const dev = await serve(dir, "dev");
    try {
      const own = await get(dev.origin, "/own-header");
      expect(own.headers.get("referrer-policy")).toBe("no-referrer");
      expect(own.headers.get("x-content-type-options")).toBe("nosniff");
    } finally {
      await dev.stop();
    }
  }, 60_000);

  it("fast start: each page covered, HSTS and the other headers on every response", async () => {
    build(dir);
    const start = await serve(dir, "start");
    try {
      for (const path of [...PAGE_PATHS, "/copied"]) {
        const page = await get(start.origin, path);
        expectCovered(page);
        expectStrict(page);
        expectCommon(page.headers, true);
        expect(page.policy.get("connect-src")).toEqual(["'self'"]);
      }
      for (const path of ["/api/data", "/robots.txt"]) {
        const other = await get(start.origin, path);
        expect(other.headers.get("content-security-policy")).toBeNull();
        expectCommon(other.headers, true);
      }
      expectCommon((await get(start.origin, "/nope", 404)).headers, true);
      await expectStreamsAndRpc(start.origin, true);
    } finally {
      await start.stop();
    }
  }, 90_000);

  it("fast start: warns at startup when pre-rendered pages have no hashes beside them", async () => {
    rmSync(join(dir, ".fast", "dist", "static", INLINE_SOURCES_FILE));
    const start = await serve(dir, "start");
    try {
      expect(start.output()).toContain(`no CSP hashes in ${INLINE_SOURCES_FILE}`);
      const page = await get(start.origin, "/still");
      expectCovered(page);
    } finally {
      await start.stop();
    }
  }, 90_000);
});

describe("fast start without middleware: the pre-built paths carry the headers", () => {
  it("a pre-rendered page (prebuiltPage), a plain ssr page (ssrPage) and a public file", async () => {
    const dir = writeApp("fast-paths", { middleware: false });
    build(dir);
    const start = await serve(dir, "start");
    try {
      const still = await get(start.origin, "/still");
      expectCovered(still);
      expectCommon(still.headers, true);
      expect(still.headers.get("x-fast-cache")).toBe("HIT");

      const [one, two] = [await get(start.origin, "/plain"), await get(start.origin, "/plain")];
      for (const page of [one, two]) {
        expectCovered(page);
        expectCommon(page.headers, true);
      }
      // A new nonce per request, in the header as in the page.
      expect(one.policy.get("script-src")?.[0]).not.toBe(two.policy.get("script-src")?.[0]);

      const head = await fetch(`${start.origin}/still`, { method: "HEAD" });
      expect(head.headers.get("content-security-policy")).toBe(
        still.headers.get("content-security-policy"),
      );
      expectCommon((await get(start.origin, "/robots.txt")).headers, true);
      expectCommon((await get(start.origin, "/api/data")).headers, true);
    } finally {
      await start.stop();
    }
  }, 90_000);
});

// ---------------------------------------------------------------------------
// Task 3: the security config
// ---------------------------------------------------------------------------
async function devPage(name: string, config: string | undefined, path = "/live"): Promise<Page> {
  const dir = writeApp(name, { middleware: false, config });
  const dev = await serve(dir, "dev");
  try {
    return await get(dev.origin, path);
  } finally {
    await dev.stop();
  }
}

describe("security config: relaxing and turning off", () => {
  it("one origin in scriptSrc changes script-src only, appended to the default", async () => {
    const base = await devPage("base", undefined);
    const relaxed = await devPage(
      "relaxed",
      `export default { security: { csp: { scriptSrc: ["https://cdn.example.com"] } } };\n`,
    );
    const before = normalized(base.headers.get("content-security-policy"));
    const after = normalized(relaxed.headers.get("content-security-policy"));
    const [left, right] = [parsePolicy(before), parsePolicy(after)];
    const differing = [...new Set([...left.keys(), ...right.keys()])].filter(
      (name) => left.get(name)?.join(" ") !== right.get(name)?.join(" "),
    );
    expect(differing).toEqual(["script-src"]);
    expect(right.get("script-src")).toEqual([
      ...(left.get("script-src") ?? []),
      "https://cdn.example.com",
    ]);
    expectCovered(relaxed);
  }, 60_000);

  it("reportOnly sends the same policy as Content-Security-Policy-Report-Only, with reportTo", async () => {
    const page = await devPage(
      "report-only",
      `export default { security: { csp: { reportOnly: true, reportTo: "/csp-report" } } };\n`,
    );
    expect(page.headers.get("content-security-policy")).toBeNull();
    const policy = parsePolicy(page.headers.get("content-security-policy-report-only"));
    expect(policy.get("script-src")).toContain("'strict-dynamic'");
    expect(policy.get("report-uri")).toEqual(["/csp-report"]);
    expect(page.headers.get("reporting-endpoints")).toBe('fast-csp="/csp-report"');
  }, 60_000);

  it("styleAttributes: false leaves style-src-attr out", async () => {
    const page = await devPage(
      "style-attributes",
      `export default { security: { csp: { styleAttributes: false } } };\n`,
    );
    expect(page.policy.has("style-src-attr")).toBe(false);
    expect(page.headers.get("content-security-policy")).not.toContain("unsafe-inline");
  }, 60_000);

  it("csp: false sends no policy and keeps the other headers", async () => {
    const page = await devPage("csp-off", `export default { security: { csp: false } };\n`);
    expect(page.headers.get("content-security-policy")).toBeNull();
    expectCommon(page.headers, false);
  }, 60_000);

  it("headers: false sends only the policy", async () => {
    const page = await devPage("headers-off", `export default { security: { headers: false } };\n`);
    expectCovered(page);
    for (const name of COMMON) expect(page.headers.get(name)).toBeNull();
  }, 60_000);

  it("fast dev: referrerPolicy, permissionsPolicy and crossOriginResourcePolicy off by name", async () => {
    const page = await devPage(
      "some-off",
      `export default { security: { headers: { referrerPolicy: false, permissionsPolicy: false, crossOriginResourcePolicy: false } } };\n`,
    );
    expect(page.headers.get("referrer-policy")).toBeNull();
    expect(page.headers.get("permissions-policy")).toBeNull();
    expect(page.headers.get("cross-origin-resource-policy")).toBeNull();
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("cross-origin-opener-policy")).toBe("same-origin");
  }, 60_000);

  it("fast start: hsts, contentTypeOptions and crossOriginOpenerPolicy off by name; a feature allowed", async () => {
    const dir = writeApp("others-off", {
      middleware: false,
      config:
        `import { defineConfig } from "@fast/core/config";\n` +
        `export default defineConfig({ security: { headers: { hsts: false, contentTypeOptions: false, crossOriginOpenerPolicy: false, permissionsPolicy: { camera: ["self"] } } } });\n`,
    });
    build(dir);
    const start = await serve(dir, "start");
    try {
      for (const path of ["/plain", "/still", "/robots.txt"]) {
        const { headers } = await get(start.origin, path);
        expect(headers.get("strict-transport-security")).toBeNull();
        expect(headers.get("x-content-type-options")).toBeNull();
        expect(headers.get("cross-origin-opener-policy")).toBeNull();
        expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
        expect(headers.get("permissions-policy")).toBe(
          "camera=(self), microphone=(), geolocation=(), payment=()",
        );
      }
    } finally {
      await start.stop();
    }
  }, 90_000);
});

// ---------------------------------------------------------------------------
// Task 3: refused at load, and a type error
// ---------------------------------------------------------------------------
function messageOf(config: unknown): string {
  try {
    validateFastConfig(config, root);
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

describe("validateFastConfig(): the security block", () => {
  it("refuses 'unsafe-inline' and 'unsafe-eval' in a source list, naming the key path", () => {
    expect(messageOf({ security: { csp: { scriptSrc: ["'unsafe-inline'"] } } })).toBe(
      "fast.config.ts: security.csp.scriptSrc cannot contain 'unsafe-inline': it would let any injected inline script or style run. Fast covers its own inline content with nonces and hashes.",
    );
    expect(messageOf({ security: { csp: { styleSrc: ["'self'", "'unsafe-eval'"] } } })).toContain(
      "security.csp.styleSrc cannot contain 'unsafe-eval'",
    );
    expect(messageOf({ security: { csp: { connectSrc: ["*"] } } })).toContain(
      "security.csp.connectSrc cannot contain *",
    );
  });

  it("refuses data: in scriptSrc, an unquoted keyword and a source that is not one", () => {
    expect(messageOf({ security: { csp: { scriptSrc: ["data:"] } } })).toContain(
      "security.csp.scriptSrc cannot contain data:",
    );
    expect(messageOf({ security: { csp: { imgSrc: ["self"] } } })).toBe(
      `fast.config.ts: security.csp.imgSrc has "self": write it in quotes, 'self'.`,
    );
    expect(
      messageOf({ security: { csp: { fontSrc: ["https://a.example; script-src *"] } } }),
    ).toContain(
      `security.csp.fontSrc has "https://a.example; script-src *", which is not a source`,
    );
  });

  it("refuses a value outside a literal union, listing the values", () => {
    expect(messageOf({ security: { headers: { referrerPolicy: "loose" } } })).toBe(
      'fast.config.ts: security.headers.referrerPolicy must be "no-referrer", "no-referrer-when-downgrade", "origin", "origin-when-cross-origin", "same-origin", "strict-origin", "strict-origin-when-cross-origin", "unsafe-url" or false, not "loose".',
    );
    expect(messageOf({ security: { headers: { crossOriginResourcePolicy: "any" } } })).toContain(
      "security.headers.crossOriginResourcePolicy must be",
    );
  });

  it("refuses wrong types, unknown keys and features, and a bad maxAge or reportTo", () => {
    expect(messageOf({ security: { csp: { scriptSrc: "https://a.example" } } })).toBe(
      'fast.config.ts: security.csp.scriptSrc must be an array, not "https://a.example".',
    );
    expect(messageOf({ security: { csp: { scriptSrcs: [] } } })).toContain(
      'unknown key "security.csp.scriptSrcs". Did you mean "security.csp.scriptSrc"?',
    );
    expect(messageOf({ security: { headers: { permissionsPolicy: { camra: [] } } } })).toBe(
      'fast.config.ts: unknown feature "security.headers.permissionsPolicy.camra". Did you mean "camera"?',
    );
    expect(
      messageOf({ security: { headers: { permissionsPolicy: { camera: ["evil.com"] } } } }),
    ).toContain("security.headers.permissionsPolicy.camera has");
    expect(messageOf({ security: { headers: { hsts: { maxAge: -1 } } } })).toContain(
      "security.headers.hsts.maxAge must be a whole number of seconds",
    );
    expect(messageOf({ security: { csp: { reportTo: "report me" } } })).toContain(
      "security.csp.reportTo must be a path",
    );
    expect(messageOf({ security: { csp: true } })).toBe(
      "fast.config.ts: security.csp must be an object or false, not true.",
    );
  });

  it("accepts every key at a valid value", () => {
    const config = {
      security: {
        csp: {
          defaultSrc: ["https://a.example"],
          scriptSrc: ["'self'", "https://cdn.example.com", "'sha256-abc='"],
          styleSrc: ["https://fonts.googleapis.com"],
          imgSrc: ["data:", "https:", "*.example.com"],
          fontSrc: ["https://fonts.gstatic.com"],
          connectSrc: ["wss://rt.example.com", "localhost:3000"],
          mediaSrc: ["blob:"],
          frameSrc: ["https://www.youtube.com"],
          workerSrc: ["'self'"],
          manifestSrc: ["'self'"],
          formAction: ["https://pay.example.com"],
          frameAncestors: ["'self'"],
          baseUri: ["'self'"],
          reportOnly: true,
          styleAttributes: false,
          reportTo: "https://report.example.com/csp",
        },
        headers: {
          hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
          contentTypeOptions: true,
          referrerPolicy: "no-referrer",
          permissionsPolicy: {
            camera: ["self"],
            fullscreen: ["*"],
            payment: ["https://pay.example"],
          },
          crossOriginOpenerPolicy: "same-origin-allow-popups",
          crossOriginResourcePolicy: "cross-origin",
        },
      },
    };
    expect(validateFastConfig(config, root)).toBe(config);
    expect(validateFastConfig({ security: { csp: false, headers: false } }, root)).toBeDefined();
  });

  it("fast dev exits 1 on 'unsafe-inline', naming the key path", () => {
    const dir = writeApp("refused", {
      middleware: false,
      config: `export default { security: { csp: { scriptSrc: ["'unsafe-inline'"] } } };\n`,
    });
    const result = Bun.spawnSync(["bun", CLI, "dev", "--port", "0"], { cwd: dir, timeout: 30_000 });
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString() + result.stderr.toString()).toContain(
      "security.csp.scriptSrc cannot contain 'unsafe-inline'",
    );
  }, 60_000);
});

describe("validateFastConfig(): reportTo and HSTS preload", () => {
  it("reportTo: a same-origin path or an https URL", () => {
    for (const reportTo of ["/csp-report", "/r?x=1", "https://report.example.com/csp"]) {
      expect(validateFastConfig({ security: { csp: { reportTo } } }, root)).toBeDefined();
    }
  });

  it("reportTo: refuses a protocol-relative URL, http, backslashes and quotes", () => {
    for (const reportTo of [
      "//evil.example/r",
      "/\\evil.example/r",
      "\\\\evil.example",
      "http://report.example.com/csp",
      "/a\\b",
      '/a"b',
      "/a'b",
      "csp-report",
    ]) {
      expect(messageOf({ security: { csp: { reportTo } } })).toBe(
        `fast.config.ts: security.csp.reportTo must be a path on this origin such as "/csp-report" or an https URL, not ${JSON.stringify(reportTo)}.`,
      );
    }
  });

  it("hsts.preload: refused unless includeSubDomains and a max-age of a year or more", () => {
    expect(
      messageOf({ security: { headers: { hsts: { preload: true, includeSubDomains: false } } } }),
    ).toBe(
      "fast.config.ts: security.headers.hsts.preload needs includeSubDomains: true and a maxAge of at least 31536000; preload lists refuse anything less.",
    );
    expect(
      messageOf({ security: { headers: { hsts: { preload: true, maxAge: 600 } } } }),
    ).toContain("security.headers.hsts.preload needs");
    expect(
      validateFastConfig({ security: { headers: { hsts: { preload: true } } } }, root),
    ).toBeDefined();
    expect(
      validateFastConfig(
        { security: { headers: { hsts: { preload: false, maxAge: 600 } } } },
        root,
      ),
    ).toBeDefined();
  });
});

describe("fast dev: a page whose route or middleware sets its own CSP", () => {
  it("keeps the app's policy and warns once per route that hydration will be blocked", async () => {
    const dir = writeApp("own-csp", { middleware: false });
    writeFileSync(
      join(dir, "routes", "_middleware.ts"),
      `export default async function own(ctx, next) {\n` +
        `  const res = await next();\n` +
        `  if (ctx.url.pathname === "/live") res.headers.set("Content-Security-Policy", "default-src 'self'");\n` +
        `  return res;\n` +
        `}\n`,
    );
    const dev = await serve(dir, "dev");
    try {
      for (let i = 0; i < 3; i++) {
        const page = await get(dev.origin, "/live");
        expect(page.headers.get("content-security-policy")).toBe("default-src 'self'");
      }
      await get(dev.origin, "/plain");
      await Bun.sleep(100);
      const warnings = dev.output().split("/live sets its own Content-Security-Policy").length - 1;
      expect(warnings).toBe(1);
      expect(dev.output()).toContain(
        "[fast] /live sets its own Content-Security-Policy, so Fast left it as it is. It does not have this page's nonce or hashes, so the browser will block the page's scripts and hydration. Add sources with security.csp in fast.config.ts instead.",
      );
      expect(dev.output()).not.toContain("/plain sets its own");
    } finally {
      await dev.stop();
    }
  }, 60_000);
});

// A same-origin script, a listed CDN one and an unlisted one, written in JSX, in each mode.
const APP_SCRIPTS =
  `<script src="/app.js"></script>` +
  `<script src="https://cdn.example.com/lib.js"></script>` +
  `<script src="https://evil.example/x.js"></script>`;

function writeScriptApp(name: string): string {
  const dir = writeApp(name, {
    middleware: false,
    config: `export default { security: { csp: { scriptSrc: ["https://cdn.example.com"] } } };\n`,
  });
  const modes: Record<string, string> = {
    "s-ssr": `export const renderMode = "ssr";\n`,
    "s-static": `export const renderMode = "static";\n`,
    "s-isr": `export const renderMode = "isr";\nexport const revalidate = 60;\n`,
    "s-ppr": `export const renderMode = "ppr";\n`,
  };
  for (const [file, mode] of Object.entries(modes)) {
    writeFileSync(
      join(dir, "routes", `${file}.tsx`),
      `${mode}export default function P() { return <main><p>scripts</p>${APP_SCRIPTS}</main>; }\n`,
    );
  }
  writeFileSync(join(dir, "public", "app.js"), "window.appRan = true;\n");
  return dir;
}

async function expectAppScripts(origin: string): Promise<void> {
  for (const path of ["/s-ssr", "/s-static", "/s-isr", "/s-ppr"]) {
    const page = await get(origin, path);
    const sources = {
      scriptSrc: page.policy.get("script-src") ?? [],
      styleSrc: page.policy.get("style-src") ?? [],
    };
    // Only the unlisted origin is left uncovered, and it is left as the app wrote it.
    expect(uncovered(page.html, sources)).toEqual([
      "<script src=https://evil.example/x.js nonce=null>",
    ]);
    expect(page.html).toContain(`<script src="https://evil.example/x.js"></script>`);
  }
}

describe("app scripts under 'strict-dynamic': covered by origin, in every render mode", () => {
  it("fast dev", async () => {
    const dev = await serve(writeScriptApp("scripts-dev"), "dev");
    try {
      await expectAppScripts(dev.origin);
    } finally {
      await dev.stop();
    }
  }, 60_000);

  it("fast start, the pre-rendered page included", async () => {
    const dir = writeScriptApp("scripts-start");
    build(dir);
    const start = await serve(dir, "start");
    try {
      await expectAppScripts(start.origin);
    } finally {
      await start.stop();
    }
  }, 90_000);
});

describe("fast config: the resolved headers", () => {
  it("prints each header fast start sends, with the config applied", () => {
    const dir = writeApp("config-command", {
      middleware: false,
      config: `export default { security: { csp: { imgSrc: ["https://img.example"] }, headers: { referrerPolicy: "no-referrer" } } };\n`,
    });
    const result = Bun.spawnSync(["bun", CLI, "config"], { cwd: dir, timeout: 30_000 });
    expect(result.exitCode).toBe(0);
    const out = result.stdout.toString();
    expect(out).toContain(
      "Content-Security-Policy: default-src 'self'; script-src <nonce or hashes> 'strict-dynamic' 'self' https:;",
    );
    expect(out).toContain("img-src 'self' data: blob: https://img.example;");
    expect(out).toContain("Strict-Transport-Security: max-age=31536000; includeSubDomains");
    expect(out).toContain("Referrer-Policy: no-referrer");
    expect(out).toMatch(/^security\.csp\.imgSrc +\["https:\/\/img\.example"\] +fast\.config\.ts$/m);
  }, 60_000);
});

describe("FastConfig: the security block's types", () => {
  it("'unsafe-inline' in scriptSrc and a bad referrerPolicy are type errors; a valid block checks", () => {
    const dir = fixtureDir("security-config-types");
    writeFixture(dir, {
      "routes/config.ts":
        `import { defineConfig } from "@fast/core/config";\n` +
        `export const good = defineConfig({\n` +
        `  security: {\n` +
        `    csp: { scriptSrc: ["'self'", "https://cdn.example.com", "*.example.com", "'sha256-x'"], connectSrc: ["wss://rt.example.com", "data:"], reportOnly: true },\n` +
        `    headers: { hsts: false, referrerPolicy: "no-referrer", permissionsPolicy: { camera: ["self"] }, crossOriginOpenerPolicy: "unsafe-none", crossOriginResourcePolicy: false },\n` +
        `  },\n` +
        `});\n` +
        `export const unsafeInline = defineConfig({ security: { csp: { scriptSrc: ["'unsafe-inline'"] } } });\n` +
        `export const unsafeEval = defineConfig({ security: { csp: { scriptSrc: ["'unsafe-eval'"] } } });\n` +
        `export const dataScript = defineConfig({ security: { csp: { scriptSrc: ["data:"] } } });\n` +
        `export const referrer = defineConfig({ security: { headers: { referrerPolicy: "loose" } } });\n` +
        `export const feature = defineConfig({ security: { headers: { permissionsPolicy: { camra: [] } } } });\n` +
        `export const opener = defineConfig({ security: { headers: { crossOriginOpenerPolicy: "open" } } });\n`,
    });
    try {
      const { exitCode, output } = typecheck(dir);
      expect(exitCode).not.toBe(0);
      const lines = [...output.matchAll(/config\.ts\((\d+),\d+\): error/g)].map((m) =>
        Number(m[1]),
      );
      expect([...new Set(lines)]).toEqual([8, 9, 10, 11, 12, 13]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
