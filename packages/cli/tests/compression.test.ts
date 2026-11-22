import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

import {
  _leaveUncompressed,
  type Bytes,
  createCompressor,
  createStaticBudget,
  type Encoding,
  isCompressibleType,
  MIN_COMPRESS_BYTES,
  pickEncoding,
  readCompression,
} from "../src/compression";

// PRD-143 FR2: `fast start` compresses text responses per Accept-Encoding, after
// sealing, shared pages once, with Vary; server.compression: false turns it off.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const BIG_TEXT = "Fast compresses what it sends. ".repeat(200);

function decode(bytes: Uint8Array, encoding: string | null): string {
  if (Object.is(encoding, "br")) return brotliDecompressSync(bytes).toString("utf8");
  if (Object.is(encoding, "gzip")) return gunzipSync(bytes).toString("utf8");
  return new TextDecoder().decode(bytes);
}

// ---------------------------------------------------------------------------
// Task 2: the pieces
// ---------------------------------------------------------------------------
describe("pickEncoding(): Accept-Encoding", () => {
  it("br and gzip offered: br", () => {
    expect(pickEncoding("gzip, deflate, br")).toBe("br");
  });

  it("gzip only: gzip", () => {
    expect(pickEncoding("gzip")).toBe("gzip");
  });

  it("br refused with q=0: gzip", () => {
    expect(pickEncoding("br;q=0, gzip;q=0.5")).toBe("gzip");
  });

  it("none, identity or an empty header: no encoding", () => {
    expect(pickEncoding(null)).toBeNull();
    expect(pickEncoding("")).toBeNull();
    expect(pickEncoding("identity")).toBeNull();
    expect(pickEncoding("deflate")).toBeNull();
  });

  it("a wildcard: br, unless br is refused", () => {
    expect(pickEncoding("*")).toBe("br");
    expect(pickEncoding("br;q=0, *")).toBe("gzip");
    expect(pickEncoding("*;q=0")).toBeNull();
  });
});

describe("isCompressibleType(): text responses only", () => {
  it("HTML, JS, CSS, JSON and SVG: compressible", () => {
    for (const type of [
      "text/html",
      "text/html; charset=utf-8",
      "text/css",
      "text/javascript",
      "application/javascript",
      "application/json;charset=utf-8",
      "application/manifest+json",
      "image/svg+xml",
    ]) {
      expect(isCompressibleType(type)).toBe(true);
    }
  });

  it("images, fonts, streams and no type: left alone", () => {
    for (const type of ["image/png", "font/woff2", "text/event-stream", "application/zip", null]) {
      expect(isCompressibleType(type)).toBe(false);
    }
  });
});

describe("readCompression(): server.compression", () => {
  it("unset: on", () => {
    expect(readCompression(undefined)).toBe(true);
    expect(readCompression({})).toBe(true);
  });

  it("false: off", () => {
    expect(readCompression({ compression: false })).toBe(false);
  });

  it("anything but a boolean: an error naming the key", () => {
    expect(() => readCompression({ compression: "yes" })).toThrow(
      "fast.config.ts server.compression must be true or false",
    );
  });
});

function counted(): {
  calls: { encoding: Encoding; once: boolean }[];
  encode: (bytes: Bytes, encoding: Encoding, once: boolean) => Promise<Bytes>;
} {
  const calls: { encoding: Encoding; once: boolean }[] = [];
  const real = createCompressor();
  return {
    calls,
    encode: async (bytes, encoding, once) => {
      calls.push({ encoding, once });
      return real.encode(bytes, encoding, once);
    },
  };
}

function request(acceptEncoding?: string, method = "GET"): Request {
  const headers: Record<string, string> = {};
  if (acceptEncoding !== undefined) headers["accept-encoding"] = acceptEncoding;
  return new Request("http://localhost/", { method, headers });
}

function html(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { headers: { "Content-Type": "text/html", ...headers } });
}

describe("createCompressor(): per response", () => {
  it("a large page: compressed, Vary set, the bytes decode to the page", async () => {
    const compressor = createCompressor();
    const res = await compressor.respond(request("br, gzip"), html(BIG_TEXT));
    expect(res.headers.get("content-encoding")).toBe("br");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(decode(await res.bytes(), "br")).toBe(BIG_TEXT);
  });

  it("gzip only: gzip", async () => {
    const res = await createCompressor().respond(request("gzip"), html(BIG_TEXT));
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(decode(await res.bytes(), "gzip")).toBe(BIG_TEXT);
  });

  it("no Accept-Encoding: sent as it is, Vary still set", async () => {
    const res = await createCompressor().respond(request(), html(BIG_TEXT));
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(await res.text()).toBe(BIG_TEXT);
  });

  it(`under ${MIN_COMPRESS_BYTES} bytes: sent as it is`, async () => {
    const res = await createCompressor().respond(request("br"), html("<p>small</p>"));
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(await res.text()).toBe("<p>small</p>");
  });

  it("an image, an already encoded body, a no-transform or a HEAD: left alone", async () => {
    const compressor = createCompressor();
    const png = new Response(new Uint8Array(4096), { headers: { "Content-Type": "image/png" } });
    expect((await compressor.respond(request("br"), png)).headers.get("content-encoding")).toBe(
      null,
    );
    const encoded = html(BIG_TEXT, { "Content-Encoding": "identity" });
    expect((await compressor.respond(request("br"), encoded)).headers.get("content-encoding")).toBe(
      "identity",
    );
    const kept = html(BIG_TEXT, { "Cache-Control": "no-transform" });
    expect((await compressor.respond(request("br"), kept)).headers.get("content-encoding")).toBe(
      null,
    );
    const head = await compressor.respond(request("br", "HEAD"), html(BIG_TEXT));
    expect(head.headers.get("content-encoding")).toBeNull();
  });

  it("an existing Vary: Accept-Encoding added to it", async () => {
    const res = await createCompressor().respond(request("br"), html(BIG_TEXT, { Vary: "Origin" }));
    expect(res.headers.get("vary")).toBe("Origin, Accept-Encoding");
  });

  it("status and other headers: kept", async () => {
    const res = await createCompressor().respond(
      request("br"),
      new Response(BIG_TEXT, {
        status: 404,
        headers: { "Content-Type": "text/html", "Content-Security-Policy": "default-src 'self'" },
      }),
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
  });

  it("a shared page served twice: compressed once", async () => {
    const spy = counted();
    const compressor = createCompressor({ encode: spy.encode });
    const shared = { "Cache-Control": "public, max-age=0, must-revalidate" };
    const first = await compressor.respond(request("br"), html(BIG_TEXT, shared));
    const second = await compressor.respond(request("br"), html(BIG_TEXT, shared));
    expect(await second.bytes()).toEqual(await first.bytes());
    expect(spy.calls).toEqual([{ encoding: "br", once: true }]);
  });

  it("a shared page asked for twice at once: compressed once", async () => {
    const spy = counted();
    const compressor = createCompressor({ encode: spy.encode });
    const shared = { "Cache-Control": "public, max-age=0, must-revalidate" };
    await Promise.all([
      compressor.respond(request("gzip"), html(BIG_TEXT, shared)),
      compressor.respond(request("gzip"), html(BIG_TEXT, shared)),
    ]);
    expect(spy.calls).toEqual([{ encoding: "gzip", once: true }]);
  });

  it("a nonced or private page: compressed per response", async () => {
    const spy = counted();
    const compressor = createCompressor({ encode: spy.encode });
    const nonced = {
      "Cache-Control": "public",
      "Content-Security-Policy": "script-src 'nonce-abc'",
    };
    await compressor.respond(request("br"), html(BIG_TEXT, nonced));
    await compressor.respond(request("br"), html(BIG_TEXT, nonced));
    await compressor.respond(request("br"), html(BIG_TEXT));
    expect(spy.calls).toEqual([
      { encoding: "br", once: false },
      { encoding: "br", once: false },
      { encoding: "br", once: false },
    ]);
  });
});

describe("createCompressor(): static routes", () => {
  it("compressed once, up front: each encoding served from what was kept", async () => {
    const spy = counted();
    const compressor = createCompressor({ encode: spy.encode });
    const route = await compressor.staticRoute(html(BIG_TEXT));
    expect(typeof route).toBe("function");
    const answer = route as (req: Request) => Response;
    for (let i = 0; i < 3; i++) {
      const br = answer(request("br"));
      expect(br.headers.get("content-encoding")).toBe("br");
      expect(decode(await br.bytes(), "br")).toBe(BIG_TEXT);
      const gzip = answer(request("gzip"));
      expect(decode(await gzip.bytes(), "gzip")).toBe(BIG_TEXT);
      const plain = answer(request());
      expect(plain.headers.get("content-encoding")).toBeNull();
      expect(await plain.text()).toBe(BIG_TEXT);
    }
    expect(spy.calls.length).toBe(2);
  });

  it("an ETag per encoding, and If-None-Match answered 304", async () => {
    const route = (await createCompressor().staticRoute(html(BIG_TEXT))) as (
      req: Request,
    ) => Response;
    const br = route(request("br"));
    const plain = route(request());
    const brTag = br.headers.get("etag");
    expect(brTag).not.toBeNull();
    expect(brTag).not.toBe(plain.headers.get("etag"));
    const again = route(
      new Request("http://localhost/", {
        headers: { "accept-encoding": "br", "if-none-match": brTag ?? "" },
      }),
    );
    expect(again.status).toBe(304);
    expect(again.headers.get("vary")).toBe("Accept-Encoding");
  });

  it("HEAD: the headers with no body", async () => {
    const route = (await createCompressor().staticRoute(html(BIG_TEXT))) as (
      req: Request,
    ) => Response;
    const head = route(request("br", "HEAD"));
    expect(head.headers.get("content-encoding")).toBe("br");
    expect((await head.bytes()).length).toBe(0);
  });

  it("small or not text: the Response as it was", async () => {
    const compressor = createCompressor();
    const small = html("<p>hi</p>");
    expect(await compressor.staticRoute(small)).toBe(small);
    expect(small.headers.get("vary")).toBe("Accept-Encoding");
    const png = new Response(new Uint8Array(4096), { headers: { "Content-Type": "image/png" } });
    expect(await compressor.staticRoute(png)).toBe(png);
  });

  it("the br and gzip variants: no Content-Length carried over from the identity", async () => {
    const withLength = html(BIG_TEXT, { "Content-Length": String(BIG_TEXT.length) });
    const route = (await createCompressor().staticRoute(withLength)) as (req: Request) => Response;
    for (const encoding of ["br", "gzip"]) {
      const res = route(request(encoding));
      const bytes = await res.bytes();
      const length = res.headers.get("content-length");
      expect(length === null || Object.is(Number(length), bytes.length)).toBe(true);
      expect(Number(length ?? bytes.length)).not.toBe(BIG_TEXT.length);
    }
  });
});

// ---------------------------------------------------------------------------
// Review: static routes within publicMaxMemoryBytes (PRD-106)
// ---------------------------------------------------------------------------
describe("createCompressor(): static routes within the memory budget", () => {
  it("what is stored counts against the budget", async () => {
    const budget = createStaticBudget({ file: 1_000_000, total: 1_000_000 }, 100);
    const route = await createCompressor().staticRoute(html(BIG_TEXT), budget);
    expect(typeof route).toBe("function");
    expect(budget.held).toBeGreaterThan(100 + BIG_TEXT.length);
  });

  it("a body over the per-file limit: served as it is, nothing compressed or stored", async () => {
    const spy = counted();
    const budget = createStaticBudget({ file: 1000, total: 1_000_000 }, 0);
    const big = html(BIG_TEXT);
    expect(await createCompressor({ encode: spy.encode }).staticRoute(big, budget)).toBe(big);
    expect(big.headers.get("vary")).toBe("Accept-Encoding");
    expect(spy.calls).toEqual([]);
    expect(budget.held).toBe(0);
  });

  it("a budget already spent: served as it is, nothing compressed", async () => {
    const spy = counted();
    const budget = createStaticBudget({ file: 1_000_000, total: 10_000 }, 9_000);
    const big = html(BIG_TEXT);
    expect(await createCompressor({ encode: spy.encode }).staticRoute(big, budget)).toBe(big);
    expect(spy.calls).toEqual([]);
    expect(budget.held).toBe(9_000);
  });

  it("the identity fits but the identity and its encodings do not: no Brotli work spent", async () => {
    const spy = counted();
    // Room for the identity and a little over, not for a gzip copy beside it.
    const budget = createStaticBudget({ file: 1_000_000, total: BIG_TEXT.length + 50 }, 0);
    const big = html(BIG_TEXT);
    expect(await createCompressor({ encode: spy.encode }).staticRoute(big, budget)).toBe(big);
    expect(spy.calls.filter((call) => Object.is(call.encoding, "br"))).toEqual([]);
    expect(spy.calls.length).toBeLessThanOrEqual(1);
    expect(budget.held).toBe(0);
  });

  it("the first routes fill the budget, the rest are served as they are", async () => {
    const compressor = createCompressor();
    const budget = createStaticBudget({ file: 1_000_000, total: BIG_TEXT.length * 2 }, 0);
    const first = await compressor.staticRoute(html(BIG_TEXT), budget);
    const second = await compressor.staticRoute(html(BIG_TEXT), budget);
    expect(typeof first).toBe("function");
    expect(second).toBeInstanceOf(Response);
    expect(budget.held).toBeLessThanOrEqual(BIG_TEXT.length * 2);
  });
});

// ---------------------------------------------------------------------------
// Review: never compressed beside a secret (BREACH), failures, Vary, eviction
// ---------------------------------------------------------------------------
describe("createCompressor(): what is never compressed", () => {
  it("a response marked as carrying the CSRF token: sent as it is", async () => {
    const res = await createCompressor().respond(request("br"), _leaveUncompressed(html(BIG_TEXT)));
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(await res.text()).toBe(BIG_TEXT);
  });

  it("a response that sets a cookie: sent as it is", async () => {
    const res = await createCompressor().respond(
      request("br"),
      html(BIG_TEXT, { "Set-Cookie": "a=1; Path=/" }),
    );
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(await res.text()).toBe(BIG_TEXT);
  });

  it("a static Response that sets a cookie: left as it was", async () => {
    const cookie = html(BIG_TEXT, { "Set-Cookie": "a=1; Path=/" });
    expect(await createCompressor().staticRoute(cookie)).toBe(cookie);
  });
});

describe("createCompressor(): an encoder that fails", () => {
  const failing = async (): Promise<Bytes> => {
    throw new Error("encoder down");
  };

  it("per response: the identity bytes, not a 500", async () => {
    const res = await createCompressor({ encode: failing }).respond(request("br"), html(BIG_TEXT));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(await res.text()).toBe(BIG_TEXT);
  });

  it("a shared page: the identity bytes, and the next request tries again", async () => {
    let calls = 0;
    const flaky = async (bytes: Bytes, encoding: Encoding, once: boolean): Promise<Bytes> => {
      calls++;
      if (Object.is(calls, 1)) throw new Error("encoder down");
      return createCompressor().encode(bytes, encoding, once);
    };
    const compressor = createCompressor({ encode: flaky });
    const shared = { "Cache-Control": "public" };
    const first = await compressor.respond(request("br"), html(BIG_TEXT, shared));
    expect(first.headers.get("content-encoding")).toBeNull();
    expect(await first.text()).toBe(BIG_TEXT);
    const second = await compressor.respond(request("br"), html(BIG_TEXT, shared));
    expect(second.headers.get("content-encoding")).toBe("br");
  });

  it("a static route: the Response as it was", async () => {
    const page = html(BIG_TEXT);
    expect(await createCompressor({ encode: failing }).staticRoute(page)).toBe(page);
  });
});

describe("createCompressor(): Vary on HEAD and 304", () => {
  it("a HEAD of a text type: Vary set, nothing encoded", async () => {
    const res = await createCompressor().respond(request("br", "HEAD"), html(BIG_TEXT));
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(res.headers.get("content-encoding")).toBeNull();
  });

  it("a 304: Vary set", async () => {
    const res = await createCompressor().respond(
      request("br"),
      new Response(null, { status: 304, headers: { ETag: '"x"' } }),
    );
    expect(res.status).toBe(304);
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
  });
});

// PRD-153: a response the server built itself, Vary already on it, answered from the
// request alone.
describe("createCompressor(): respondFinished, the same answer as respond", () => {
  function built(body: string, type: string): Response {
    return new Response(body, {
      headers: [
        ["Content-Type", type],
        ["X-Content-Type-Options", "nosniff"],
        ["Vary", "Accept-Encoding"],
      ],
    });
  }

  async function snapshot(response: Response): Promise<object> {
    const encoding = response.headers.get("content-encoding");
    return {
      status: response.status,
      headers: [...response.headers.entries()].filter(([name]) => name !== "content-length"),
      body: decode(new Uint8Array(await response.arrayBuffer()), encoding),
    };
  }

  it("each method and Accept-Encoding, small and large, JSON and HTML", async () => {
    const compressor = createCompressor();
    for (const [body, type] of [
      [BIG_TEXT, "text/html"],
      ['{"a":1}', "application/json"],
      [JSON.stringify({ text: BIG_TEXT }), "application/json"],
    ] as const) {
      for (const method of ["GET", "HEAD", "POST"]) {
        for (const accept of [null, "br", "gzip", "identity", "br;q=0, gzip"]) {
          const headers: Record<string, string> =
            accept === null ? {} : { "accept-encoding": accept };
          const req = new Request("http://localhost/x", { method, headers });
          const general = await compressor.respond(req, built(body, type));
          const finished = await compressor.respondFinished(req, built(body, type));
          expect(await snapshot(finished)).toEqual(await snapshot(general));
        }
      }
    }
  });
});

describe("createCompressor(): the shared-page cache", () => {
  it("over its byte limit: the least recently used body is evicted and compressed again", async () => {
    const spy = counted();
    const compressor = createCompressor({ encode: spy.encode, sharedCacheBytes: 1 });
    const shared = { "Cache-Control": "public" };
    const other = BIG_TEXT.replace("Fast", "Slow");
    await compressor.respond(request("gzip"), html(BIG_TEXT, shared));
    await compressor.respond(request("gzip"), html(BIG_TEXT, shared));
    expect(spy.calls.length).toBe(1);
    await compressor.respond(request("gzip"), html(other, shared));
    await compressor.respond(request("gzip"), html(BIG_TEXT, shared));
    expect(spy.calls.length).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Task 2: fast start end to end
// ---------------------------------------------------------------------------

interface StartedApp {
  origin: string;
  stop: () => Promise<void>;
}

async function startApp(
  name: string,
  config: string,
  command: "start" | "dev" = "start",
): Promise<StartedApp> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `fast-${name}-`)));
  function write(rel: string, body: string): void {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  write("fast.config.ts", config);
  const text = JSON.stringify(BIG_TEXT);
  write(
    "routes/index.tsx",
    `import { state } from "@fast/core";\n` +
      // Declared: the nonced ssr page; a pure page is static by default.
      `export const renderMode = "ssr";\n` +
      `export default function Home() {\n` +
      `  const n = state(0);\n` +
      `  return <main><button onClick={() => n.value++}>{n.value}</button><p>{${text}}</p></main>;\n` +
      `}\n`,
  );
  write(
    "routes/still.tsx",
    `export const renderMode = "static";\n` +
      `export default function Still() { return <p>{${text}}</p>; }\n`,
  );
  write(
    "routes/cached.tsx",
    `export const renderMode = "isr";\n` +
      `export default function Cached() { return <p>{${text}}</p>; }\n`,
  );
  write("routes/api/big.ts", `export function GET() { return { text: ${text} }; }\n`);
  write("routes/api/small.ts", `export function GET() { return { ok: true }; }\n`);
  write(
    "routes/form.tsx",
    `import { CSRF_FIELD, csrfToken } from "@fast/core/server";\n` +
      `export function loader() { return { csrf: csrfToken() }; }\n` +
      `export default function Form({ data }) {\n` +
      `  return <form method="post"><input type="hidden" name={CSRF_FIELD} value={data.csrf} />` +
      `<p>{${text}}</p></form>;\n` +
      `}\n`,
  );
  write(
    "routes/api/cookie.ts",
    `import { Fast } from "@fast/core";\n` +
      `export function GET() {\n` +
      `  Fast.server?.cookies.set("seen", "1", { path: "/" });\n` +
      `  return { text: ${text} };\n` +
      `}\n`,
  );
  write(
    "public/shape.svg",
    `<svg xmlns="http://www.w3.org/2000/svg">${"<rect width='1' height='1'/>".repeat(100)}</svg>`,
  );

  if (Object.is(command, "start")) {
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
    if (built.exitCode !== 0) {
      throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
    }
  }
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
    rmSync(dir, { recursive: true, force: true });
  };
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, stop };
}

interface Raw {
  status: number;
  headers: Headers;
  body: string;
}

async function get(origin: string, path: string, acceptEncoding: string): Promise<Raw> {
  const res = await fetch(`${origin}${path}`, {
    headers: { "accept-encoding": acceptEncoding },
    decompress: false,
  } as RequestInit);
  const encoding = res.headers.get("content-encoding");
  return { status: res.status, headers: res.headers, body: decode(await res.bytes(), encoding) };
}

const CONFIG = `export default { validation: "optional" };\n`;

describe("fast start: compressed responses", () => {
  let app: StartedApp;
  beforeAll(async () => {
    app = await startApp("compression", CONFIG);
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  for (const path of ["/", "/still", "/cached", "/api/big", "/shape.svg"]) {
    it(`${path}: br, gzip or none per Accept-Encoding, the same content each way`, async () => {
      const plain = await get(app.origin, path, "identity");
      const br = await get(app.origin, path, "gzip, deflate, br");
      const gzip = await get(app.origin, path, "gzip");
      expect(plain.status).toBe(200);
      expect(plain.headers.get("content-encoding")).toBeNull();
      expect(br.headers.get("content-encoding")).toBe("br");
      expect(gzip.headers.get("content-encoding")).toBe("gzip");
      for (const res of [plain, br, gzip]) {
        expect(res.headers.get("vary")).toContain("Accept-Encoding");
      }
      if (!Object.is(path, "/")) {
        expect(br.body).toBe(plain.body);
        expect(gzip.body).toBe(plain.body);
      }
      expect(br.body).toContain(Object.is(path, "/shape.svg") ? "<rect" : "Fast compresses");
    });
  }

  it("a nonced page: sealed first, so the decoded body wears the header's nonce", async () => {
    const res = await get(app.origin, "/", "br");
    const policy = res.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    expect(nonce).toBeDefined();
    expect(res.body).toContain(`nonce="${nonce}"`);
  });

  it("the client script: compressed", async () => {
    const page = await get(app.origin, "/", "identity");
    const src = /<script[^>]+src="([^"]+\.js)"/.exec(page.body)?.[1];
    expect(src).toBeDefined();
    const js = await get(app.origin, src ?? "", "br");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-encoding")).toBe("br");
  });

  it("a page that rendered the CSRF token: not compressed, first visit or returning", async () => {
    const first = await fetch(`${app.origin}/form`, {
      headers: { "accept-encoding": "br, gzip" },
      decompress: false,
    } as RequestInit);
    expect(first.headers.get("content-encoding")).toBeNull();
    const body = await first.text();
    expect(body).toContain("Fast compresses");
    const cookie = (first.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie).toContain("csrf");
    // A returning visitor's token is read, not written: no Set-Cookie, still not compressed.
    const again = await fetch(`${app.origin}/form`, {
      headers: { "accept-encoding": "br, gzip", cookie },
      decompress: false,
    } as RequestInit);
    expect(again.headers.get("set-cookie")).toBeNull();
    expect(again.headers.get("content-encoding")).toBeNull();
    expect(await again.text()).toContain("Fast compresses");
  });

  it("a response that sets a cookie: not compressed", async () => {
    const res = await get(app.origin, "/api/cookie", "br, gzip");
    expect(res.headers.get("set-cookie")).toContain("seen=1");
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.body).toContain("Fast compresses");
  });

  it("a small response: not compressed", async () => {
    const res = await get(app.origin, "/api/small", "br");
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it("a static page's ETag: a 304 for the encoding it was given in", async () => {
    const first = await fetch(`${app.origin}/still`, {
      headers: { "accept-encoding": "br" },
      decompress: false,
    } as RequestInit);
    const tag = first.headers.get("etag");
    expect(tag).not.toBeNull();
    const again = await fetch(`${app.origin}/still`, {
      headers: { "accept-encoding": "br", "if-none-match": tag ?? "" },
      decompress: false,
    } as RequestInit);
    expect(again.status).toBe(304);
  });
});

describe("fast start: server.compression: false", () => {
  let app: StartedApp;
  beforeAll(async () => {
    app = await startApp(
      "compression-off",
      `export default { validation: "optional", server: { compression: false } };\n`,
    );
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it("nothing compressed and no Vary added", async () => {
    for (const path of ["/", "/still", "/api/big", "/shape.svg"]) {
      const res = await get(app.origin, path, "gzip, br");
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("vary") ?? "").not.toContain("Accept-Encoding");
    }
  });
});

describe("fast dev: not compressed", () => {
  let app: StartedApp;
  beforeAll(async () => {
    app = await startApp("compression-dev", CONFIG, "dev");
  }, 60_000);
  afterAll(async () => {
    await app.stop();
  });

  it("a large page and JSON: as they are", async () => {
    for (const path of ["/", "/api/big"]) {
      const res = await get(app.origin, path, "gzip, br");
      expect(res.headers.get("content-encoding")).toBeNull();
    }
  });
});
