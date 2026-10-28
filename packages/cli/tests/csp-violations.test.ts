import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  createViolationLog,
  CSP_REPORT_PATH,
  describeViolation,
  parseViolation,
  receiveViolationRequest,
} from "../src/csp-violations";
import { ERROR_OVERLAY_SCRIPT, renderErrorPage } from "../src/error-overlay";
import { uncovered } from "./helpers/inline-blocks";

// PRD-77 FR5: a CSP violation in fast dev reaches the terminal and the error
// overlay, naming the directive and the blocked source, deduplicated, never fatal.

const INLINE = {
  directive: "script-src-elem",
  blocked: "inline",
  document: "http://localhost:3000/csp/page?x=1",
  source: "http://localhost:3000/csp/page?x=1",
  line: 12,
  column: 7,
  sample: "window.x = 1",
  disposition: "enforce",
};

// ---------------------------------------------------------------------------
// Task 4: the report the dev client sends
// ---------------------------------------------------------------------------
describe("parseViolation(): the report the dev client sends", () => {
  it("keeps the directive, blocked source, document path, location and disposition", () => {
    expect(parseViolation(INLINE)).toEqual({
      directive: "script-src-elem",
      blocked: "inline",
      document: "/csp/page?x=1",
      source: "/csp/page?x=1",
      line: 12,
      column: 7,
      sample: "window.x = 1",
      reportOnly: false,
    });
  });

  it("refuses a body without a directive or a blocked source", () => {
    expect(parseViolation(null)).toBeNull();
    expect(parseViolation("text")).toBeNull();
    expect(parseViolation({ blocked: "inline" })).toBeNull();
    expect(parseViolation({ directive: "img-src" })).toBeNull();
  });

  it("strips terminal control characters and caps the length", () => {
    const parsed = parseViolation({
      ...INLINE,
      blocked: `https://evil.example/\u001b[2J${"a".repeat(1000)}`,
      sample: "\u0007bell",
    });
    expect(parsed?.blocked).not.toContain("\u001b");
    expect(parsed?.blocked.length).toBeLessThanOrEqual(300);
    expect(parsed?.sample).toBe("bell");
  });

  it("refuses a violation a browser extension caused, by its source or what it blocked", () => {
    for (const scheme of ["chrome-extension:", "moz-extension:", "safari-web-extension:"]) {
      expect(parseViolation({ ...INLINE, source: `${scheme}//abc/content.js` })).toBeNull();
      expect(parseViolation({ ...INLINE, blocked: `${scheme}//abc/inject.js` })).toBeNull();
    }
  });

  it("drops a location that is not a positive number", () => {
    const parsed = parseViolation({ ...INLINE, line: "12", column: -1 });
    expect(parsed?.line).toBeUndefined();
    expect(parsed?.column).toBeUndefined();
  });
});

describe("describeViolation(): one terminal line", () => {
  it("names the directive, the blocked source, the page and the line", () => {
    const parsed = parseViolation(INLINE);
    expect(parsed).not.toBeNull();
    const text = describeViolation(parsed ?? INLINE_FALLBACK);
    expect(text).toContain("script-src-elem");
    expect(text).toContain("inline");
    expect(text).toContain("/csp/page?x=1:12:7");
  });

  it("a blocked URL says which security.csp key adds its origin", () => {
    const parsed = parseViolation({
      ...INLINE,
      directive: "connect-src",
      blocked: "https://api.example.com/v1",
      line: undefined,
      column: undefined,
    });
    const text = describeViolation(parsed ?? INLINE_FALLBACK);
    expect(text).toContain("https://api.example.com/v1");
    expect(text).toContain("security.csp.connectSrc");
  });

  it("a report-only policy says nothing was blocked", () => {
    const parsed = parseViolation({ ...INLINE, disposition: "report" });
    expect(describeViolation(parsed ?? INLINE_FALLBACK)).toContain("report only");
  });
});

const INLINE_FALLBACK = {
  directive: "",
  blocked: "",
  document: "",
  reportOnly: false,
};

describe("createViolationLog(): printed once per violation", () => {
  it("prints the first report, skips repeats and refuses junk, never throwing", () => {
    const printed: string[] = [];
    const log = createViolationLog((line) => printed.push(line));
    expect(log.receive(INLINE)).toBe("printed");
    expect(log.receive(INLINE)).toBe("repeat");
    expect(log.receive({ ...INLINE, line: 13 })).toBe("printed");
    expect(log.receive({ nonsense: true })).toBe("invalid");
    expect(printed).toHaveLength(2);
    expect(printed[0]).toContain("script-src-elem");
  });
});

// ---------------------------------------------------------------------------
// Task 4: the dev client
// ---------------------------------------------------------------------------
describe("receiveViolationRequest(): only the page's own JSON, small", () => {
  const post = (init: { headers?: Record<string, string>; body?: BodyInit }): Request =>
    new Request(`http://localhost${CSP_REPORT_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...init.headers },
      body: init.body ?? JSON.stringify(INLINE),
    });

  function run(request: Request): Promise<{ status: number; printed: string[] }> {
    const printed: string[] = [];
    const log = createViolationLog((line) => printed.push(line));
    return receiveViolationRequest(request, log).then((response) => ({
      status: response.status,
      printed,
    }));
  }

  it("a same-origin JSON report: 204, printed", async () => {
    const result = await run(post({ headers: { "sec-fetch-site": "same-origin" } }));
    expect(result).toEqual({ status: 204, printed: [expect.stringContaining("script-src-elem")] });
  });

  it("a cross-site post: 403, nothing printed", async () => {
    expect(await run(post({ headers: { "sec-fetch-site": "cross-site" } }))).toEqual({
      status: 403,
      printed: [],
    });
  });

  it("text/plain or no JSON content type: 415, nothing printed", async () => {
    expect(await run(post({ headers: { "content-type": "text/plain" } }))).toEqual({
      status: 415,
      printed: [],
    });
  });

  it("over 16 KB by Content-Length, or by what arrives without one: 413, nothing printed", async () => {
    const big = JSON.stringify({ ...INLINE, sample: "x".repeat(20_000) });
    expect(await run(post({ body: big }))).toEqual({ status: 413, printed: [] });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 20; i++) controller.enqueue(new Uint8Array(1024).fill(32));
        controller.close();
      },
    });
    expect(await run(post({ body: stream }))).toEqual({ status: 413, printed: [] });
  });

  it("malformed JSON: 204, nothing printed, never a throw", async () => {
    expect(await run(post({ body: "{nope" }))).toEqual({ status: 204, printed: [] });
  });
});

describe("renderErrorPage(): under the strict policy", () => {
  it("styles itself with one marked style block, no style attributes", () => {
    const html = renderErrorPage(new Error("boom"));
    expect(html).not.toContain(" style=");
    expect(html.split("<style").length).toBe(2);
    expect(html).toContain("boom");
  });
});

describe("ERROR_OVERLAY_SCRIPT: CSP violations", () => {
  it("ignores violations a browser extension caused", () => {
    for (const scheme of ["chrome-extension", "moz-extension", "safari-web-extension"]) {
      expect(ERROR_OVERLAY_SCRIPT).toContain(scheme);
    }
  });

  it("listens for securitypolicyviolation, posts to the dev endpoint and shows the overlay", () => {
    expect(ERROR_OVERLAY_SCRIPT).toContain('addEventListener("securitypolicyviolation"');
    expect(ERROR_OVERLAY_SCRIPT).toContain(JSON.stringify(CSP_REPORT_PATH));
    expect(ERROR_OVERLAY_SCRIPT).toContain("fast-error-overlay");
  });

  it("is valid JavaScript", () => {
    const body = ERROR_OVERLAY_SCRIPT.slice(
      ERROR_OVERLAY_SCRIPT.indexOf(">") + 1,
      ERROR_OVERLAY_SCRIPT.lastIndexOf("</script>"),
    );
    // Compiled, not run: a syntax error throws here.
    expect(() => new Function(body)).not.toThrow();
  });

  it("the overlay styles itself through CSSOM, so styleAttributes: false cannot block it", () => {
    expect(ERROR_OVERLAY_SCRIPT).not.toContain('setAttribute("style"');
  });
});

// ---------------------------------------------------------------------------
// Task 4: fast dev reports, fast start does not; dev tooling on hashed pages
// ---------------------------------------------------------------------------
const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const APP: Record<string, string> = {
  "routes/global.css": "main { color: teal; }\n",
  "routes/_layout.tsx":
    `import "./global.css";\n` +
    `export default function Layout({ children }) { return <div>{children}</div>; }\n`,
  "routes/live.tsx": `export default function Live() { return <main><p>live</p></main>; }\n`,
  "routes/still.tsx":
    `export const renderMode = "static";\n` +
    `export default function Still() { return <main><p>still</p></main>; }\n`,
  "routes/hop.tsx":
    `export const navigation = "server";\n` +
    `export default function Hop() { return <main><script src="/hop.js"></script><p>hop</p></main>; }\n`,
  "public/hop.js": "window.hop = true;\n",
  "routes/broken.tsx": `export default function Broken() { throw new Error("broken on purpose"); }\n`,
};

let dir = "";
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-csp-violations-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const write = (rel: string, body: string): void => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  };
  write("package.json", JSON.stringify({ name: "csp-violations", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(APP)) write(rel, body);
});
afterAll(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
});

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(command: "start" | "dev"): Promise<Server> {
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

function report(origin: string, body: unknown): Promise<Response> {
  return fetch(origin + CSP_REPORT_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function post(origin: string, headers: Record<string, string>, body: string): Promise<Response> {
  return fetch(origin + CSP_REPORT_PATH, { method: "POST", headers, body });
}

function directive(policy: string | null, name: string): string[] {
  const part = (policy ?? "").split(";").find((p) => p.trim().startsWith(`${name} `));
  return part?.trim().split(/\s+/).slice(1) ?? [];
}

// A partial a client navigation fetches must not carry the per-process slot.
async function expectNoSlotInPartial(origin: string): Promise<void> {
  const partial = await fetch(`${origin}/__fast/nav/hop`);
  expect(partial.status).toBe(200);
  const text = await partial.text();
  expect(text).toContain("hop");
  expect(text).not.toContain('nonce=\\"fast-');
}

describe("fast dev: violations reach the terminal; dev tooling borrows a nonce", () => {
  it("prints a reported violation once, answering 204", async () => {
    const dev = await serve("dev");
    try {
      const page = await (await fetch(`${dev.origin}/live`)).text();
      expect(page).toContain("securitypolicyviolation");
      // In the head, ahead of the page, so a violation while it parses is caught.
      expect(page.indexOf("securitypolicyviolation")).toBeLessThan(page.indexOf("<body"));
      const body = { ...INLINE, document: `${dev.origin}/live`, source: `${dev.origin}/live` };
      expect((await report(dev.origin, body)).status).toBe(204);
      expect((await report(dev.origin, body)).status).toBe(204);
      expect((await report(dev.origin, { junk: 1 })).status).toBe(204);
      await Bun.sleep(100);
      const lines = dev
        .output()
        .split("\n")
        .filter((line) => line.includes("CSP violation"));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("script-src-elem");
      expect(lines[0]).toContain("/live:12:7");

      // Any open web page could post here: refused unless it is the page's own JSON.
      const spoof = JSON.stringify({
        ...INLINE,
        directive: "connect-src",
        blocked: "https://x.example/",
      });
      const json = { "content-type": "application/json" };
      expect(
        (await post(dev.origin, { ...json, "sec-fetch-site": "cross-site" }, spoof)).status,
      ).toBe(403);
      expect((await post(dev.origin, { "content-type": "text/plain" }, spoof)).status).toBe(415);
      const big = JSON.stringify({ ...INLINE, sample: "x".repeat(20_000) });
      expect((await post(dev.origin, json, big)).status).toBe(413);
      await Bun.sleep(100);
      expect(dev.output()).not.toContain("x.example");
    } finally {
      await dev.stop();
    }
  }, 30_000);

  it("a static page lists one nonce in script-src and style-src, worn by its dev style and the HMR client", async () => {
    const dev = await serve("dev");
    try {
      for (let i = 0; i < 2; i++) {
        const response = await fetch(`${dev.origin}/still`);
        const policy = response.headers.get("content-security-policy");
        const html = await response.text();
        const nonce = directive(policy, "style-src").find((s) => s.startsWith("'nonce-"));
        expect(nonce).toBeDefined();
        expect(directive(policy, "script-src")).toContain(nonce as string);
        const value = (nonce as string).slice(7, -1);
        const pattern = value.replace(/[+/=]/g, "\\$&");
        expect(html).toMatch(new RegExp(`<style [^>]*nonce="${pattern}"[^>]*>main \\{`));
        expect(html).toContain(`<script nonce="${value}">`);
        // Everything else is still hashed.
        expect(directive(policy, "script-src").some((s) => s.startsWith("'sha256-"))).toBe(true);
      }
      await expectNoSlotInPartial(dev.origin);

      // The dev error page: its style block is covered, and it has no style attributes.
      const broken = await fetch(`${dev.origin}/broken`);
      expect(broken.status).toBe(500);
      const brokenHtml = await broken.text();
      expect(brokenHtml).toContain("broken on purpose");
      expect(brokenHtml).not.toContain(" style=");
      const brokenPolicy = broken.headers.get("content-security-policy");
      expect(
        uncovered(brokenHtml, {
          scriptSrc: directive(brokenPolicy, "script-src"),
          styleSrc: directive(brokenPolicy, "style-src"),
        }),
      ).toEqual([]);
    } finally {
      await dev.stop();
    }
  }, 30_000);
});

describe("fast start: nothing of the dev reporter", () => {
  it("no listener on the page, no endpoint, a hashed page lends no nonce", async () => {
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
    expect(built.exitCode).toBe(0);
    const start = await serve("start");
    try {
      const page = await (await fetch(`${start.origin}/live`)).text();
      expect(page).not.toContain("securitypolicyviolation");
      // Production HTML is as it was before PRD-77 task 4: nothing between these two.
      expect(page).toContain('<meta charset="UTF-8">\n    <meta name="viewport"');
      expect((await report(start.origin, INLINE)).status).toBe(404);
      await Bun.sleep(100);
      expect(start.output()).not.toContain("CSP violation");
      const still = await fetch(`${start.origin}/still`);
      expect(still.headers.get("content-security-policy")).not.toContain("'nonce-");
      await expectNoSlotInPartial(start.origin);
    } finally {
      await start.stop();
    }
  }, 60_000);
});
