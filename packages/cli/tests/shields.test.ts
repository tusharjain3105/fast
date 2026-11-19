// PRD-159 task 4: shields at the request boundary, end to end. A built app, a test-key-signed
// feed in a file, under `fast start` (one process and supervised) and `fast dev`.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { Advisory, AdvisoryFeed, ShieldRule } from "../../core/src/advisories/feed";
import { installedCoreVersion, nextPatch } from "./autopatch/installed-app";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const PRELOAD = join(import.meta.dir, "autopatch", "test-keys-preload.ts");
const INSTALLED = installedCoreVersion();

let app: string;
let key: { keyId: string; publicKey: string; privateKey: CryptoKey };

const RULES: ShieldRule[] = [
  {
    action: "reject",
    status: 403,
    match: { path: "/exploit", header: { name: "x-evil", present: true } },
  },
  {
    action: "stripHeader",
    header: "x-middleware-subrequest",
    match: { header: { name: "x-middleware-subrequest", present: true } },
  },
  { action: "reject", match: { method: ["POST"], path: "/api/upload", bodyLargerThan: 16 } },
  { action: "reject", match: { path: "/static-page", query: "boom" } },
  { action: "reject", status: 403, match: { path: "/secret" } },
];

function advisory(overrides: Partial<Advisory> = {}): Advisory {
  return {
    id: "FAST-SHIELD-1",
    severity: "critical",
    package: "@fast/core",
    affected: `<${nextPatch(INSTALLED)}`,
    fixed: nextPatch(INSTALLED),
    shields: RULES,
    ...overrides,
  };
}

async function writeFeed(advisories: Advisory[]): Promise<string> {
  const now = Date.now();
  const feed: AdvisoryFeed = {
    schema: 1,
    sequence: 2,
    issuedAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + 86_400_000).toISOString(),
    revokedKeys: [],
    advisories,
  };
  const payload = JSON.stringify(feed);
  const signature = Buffer.from(
    await crypto.subtle.sign("Ed25519", key.privateKey, new TextEncoder().encode(payload)),
  ).toString("base64");
  const file = join(app, `feed-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify({ payload, signatures: [{ keyId: key.keyId, signature }] }));
  return file;
}

interface Running {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function start(
  command: "start" | "dev",
  env: Record<string, string>,
  config = 'export default { validation: "optional" };\n',
): Promise<Running> {
  writeFileSync(join(app, "fast.config.ts"), config);
  rmSync(join(app, ".fast", "cache"), { recursive: true, force: true });
  const proc = Bun.spawn(["bun", "--preload", PRELOAD, CLI, command], {
    cwd: app,
    env: {
      ...process.env,
      PORT: "0",
      NODE_ENV: command === "start" ? "production" : "development",
      FAST_TEST_ADVISORY_KEYS: JSON.stringify({
        keys: { [key.keyId]: key.publicKey },
        threshold: 1,
      }),
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = Promise.all(
    [proc.stdout, proc.stderr].map(async (stream) => {
      for await (const chunk of stream) out += decoder.decode(chunk);
    }),
  );
  const deadline = Date.now() + 60_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline && proc.exitCode === null) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  if (origin === undefined) {
    proc.kill("SIGKILL");
    await reading;
    throw new Error(`the server did not start:\n${out.slice(-3000)}`);
  }
  return {
    origin,
    output: () => out,
    stop: async () => {
      proc.kill("SIGTERM");
      await proc.exited;
      await reading;
    },
  };
}

// Raw requests: fetch would normalize `//exploit` and the like before sending.
async function raw(
  origin: string,
  line: string,
  headers: string[] = [],
  host = "localhost",
): Promise<number> {
  const { port } = new URL(origin);
  const reply = await new Promise<string>((resolveReply, reject) => {
    let text = "";
    Bun.connect({
      hostname: "127.0.0.1",
      port: Number(port),
      socket: {
        open(socket) {
          socket.write(
            `${line} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n${headers.join("\r\n")}${headers.length > 0 ? "\r\n" : ""}\r\n`,
          );
        },
        data(_socket, chunk) {
          text += new TextDecoder().decode(chunk);
        },
        close() {
          resolveReply(text);
        },
        error(_socket, error) {
          reject(error);
        },
      },
    }).catch(reject);
  });
  return Number(/^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1] ?? "0");
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  key = {
    keyId: "test-key",
    publicKey: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64"),
    privateKey: pair.privateKey,
  };
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-shields-")));
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  mkdirSync(join(app, "routes", "api"), { recursive: true });
  mkdirSync(join(app, "routes", "static-page"), { recursive: true });
  mkdirSync(join(app, "routes", "secret"), { recursive: true });
  writeFileSync(
    join(app, "routes", "secret", "index.tsx"),
    'export function loader(): { secret: string } {\n  return { secret: "the secret" };\n}\nexport default function Secret({ data }: { data: { secret: string } }) {\n  return <p>{data.secret}</p>;\n}\n',
  );
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({
      name: "shields",
      type: "module",
      dependencies: { "@fast/core": "workspace:*" },
    }),
  );
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(
    join(app, "routes", "index.tsx"),
    "export default function Home() {\n  return <p>home</p>;\n}\n",
  );
  writeFileSync(
    join(app, "routes", "exploit.ts"),
    'export function GET(): Response {\n  return new Response("reached");\n}\n',
  );
  writeFileSync(
    join(app, "routes", "api", "echo.ts"),
    'export function GET(ctx: { request: Request }): Response {\n  return new Response(String(ctx.request.headers.get("x-middleware-subrequest")));\n}\n',
  );
  writeFileSync(
    join(app, "routes", "api", "upload.ts"),
    'export async function POST(ctx: { request: Request }): Promise<Response> {\n  return new Response("got " + (await ctx.request.text()).length);\n}\nexport const csrf = false;\n',
  );
  writeFileSync(
    join(app, "routes", "static-page", "index.tsx"),
    'export const renderMode = "static";\nexport default function Page() {\n  return <p>static</p>;\n}\n',
  );
  writeFileSync(join(app, "fast.config.ts"), 'export default { validation: "optional" };\n');
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: app, env: { ...process.env } });
  if (built.exitCode !== 0) throw new Error(built.stdout.toString() + built.stderr.toString());
}, 240_000);

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
});

async function checkBlocking(server: Running): Promise<void> {
  const blocked = await fetch(`${server.origin}/exploit`, { headers: { "x-evil": "1" } });
  expect(blocked.status).toBe(403);
  const body = (await blocked.json()) as { error: string; requestId: string };
  expect(body.error).toBe("Forbidden");
  expect(body.requestId.length).toBeGreaterThan(0);
  expect(await (await fetch(`${server.origin}/exploit`)).text()).toBe("reached");
  for (const path of [
    "//exploit",
    "/%65xploit",
    "/exploit/.",
    "/./exploit",
    "/exploit;x",
    "/exploit/",
    "/EXPLOIT",
  ]) {
    const status = await raw(server.origin, `GET ${path}`, ["X-Evil: 1"]);
    expect(status, path).toBe(403);
  }
}

// ---------------------------------------------------------------------------
// Task 4: shields in fast start, fast dev and under the supervisor
// ---------------------------------------------------------------------------

describe("shields: fast start with the default config (critical, no code: true)", () => {
  it("blocks the exploit-shaped request, every bypass of it, and serves the normal one", async () => {
    const feed = await writeFeed([advisory()]);
    const server = await start("start", { FAST_ADVISORY_FEED: feed });
    try {
      await checkBlocking(server);
      // Strip: the handler never sees the header.
      const echo = await fetch(`${server.origin}/api/echo`, {
        headers: { "x-middleware-subrequest": "middleware:middleware" },
      });
      expect(await echo.text()).toBe("null");
      // A static, pre-rendered page is shielded too.
      expect((await fetch(`${server.origin}/static-page?boom`)).status).toBe(400);
      expect((await fetch(`${server.origin}/static-page`)).status).toBe(200);
      // One line when each shield loads, one the first time it blocks, then a count.
      expect(server.output().split("[shield] FAST-SHIELD-1#1 active").length - 1).toBe(1);
      expect(server.output().split("[shield] FAST-SHIELD-1#1 (/exploit) blocked").length - 1).toBe(
        1,
      );
    } finally {
      await server.stop();
    }
  }, 120_000);

  it("navigation and data URLs of a shielded page, and odd Host headers, are refused", async () => {
    const feed = await writeFeed([advisory()]);
    const server = await start("start", { FAST_ADVISORY_FEED: feed });
    try {
      expect(await raw(server.origin, "GET /secret")).toBe(403);
      for (const path of [
        "/__fast/nav/secret",
        "/__fast/data/secret",
        "/__fast/nav//secret",
        "/__fast/data/%73ecret",
        "/__fast/nav/./secret/",
        "/__fast/%64ata/secret",
      ]) {
        expect(await raw(server.origin, `GET ${path}`), path).toBe(403);
      }
      for (const host of ["x/y", "x?y", "x#y", "a/b?c#d"]) {
        expect(await raw(server.origin, "GET /secret", [], host), host).toBe(403);
      }
      // Not over-blocked: another page's navigation URL is served.
      expect(await raw(server.origin, "GET /__fast/data/static-page")).not.toBe(403);
    } finally {
      await server.stop();
    }
  }, 120_000);

  it("a streamed body is counted and refused once over the limit", async () => {
    const feed = await writeFeed([advisory()]);
    const server = await start("start", { FAST_ADVISORY_FEED: feed });
    try {
      const stream = (size: number): ReadableStream<Uint8Array> =>
        new ReadableStream({
          start(controller): void {
            controller.enqueue(new Uint8Array(size).fill(97));
            controller.close();
          },
        });
      const big = await fetch(`${server.origin}/api/upload`, { method: "POST", body: stream(64) });
      expect(big.status).toBe(400);
      const small = await fetch(`${server.origin}/api/upload`, { method: "POST", body: stream(8) });
      expect(await small.text()).toBe("got 8");
      const declared = await fetch(`${server.origin}/api/upload`, {
        method: "POST",
        body: "x".repeat(17),
      });
      expect(declared.status).toBe(400);
    } finally {
      await server.stop();
    }
  }, 120_000);

  it("off: security.autoPatch false, FAST_ADVISORY_FEED=off, or a severity not enabled", async () => {
    const feed = await writeFeed([advisory()]);
    for (const [env, config] of [
      [
        { FAST_ADVISORY_FEED: feed },
        'export default { validation: "optional", security: { autoPatch: false } };\n',
      ],
      [{ FAST_ADVISORY_FEED: "off" }, 'export default { validation: "optional" };\n'],
      [
        { FAST_ADVISORY_FEED: await writeFeed([advisory({ severity: "high" })]) },
        'export default { validation: "optional" };\n',
      ],
    ] as const) {
      const server = await start("start", env, config);
      try {
        const res = await fetch(`${server.origin}/exploit`, { headers: { "x-evil": "1" } });
        expect(await res.text()).toBe("reached");
        expect(server.output()).not.toContain("[shield]");
      } finally {
        await server.stop();
      }
    }
  }, 180_000);

  it("retired once the installed version has the fix", async () => {
    const feed = await writeFeed([advisory({ affected: `<${INSTALLED}`, fixed: INSTALLED })]);
    const server = await start("start", { FAST_ADVISORY_FEED: feed });
    try {
      const res = await fetch(`${server.origin}/exploit`, { headers: { "x-evil": "1" } });
      expect(await res.text()).toBe("reached");
    } finally {
      await server.stop();
    }
  }, 120_000);
});

describe("fast dev: advisory and drift lines (PRD-159 FR5)", () => {
  it("one line for an advisory on the installed version, one for a patch the lockfile lacks", async () => {
    const feed = await writeFeed([advisory()]);
    const patched = join(app, ".fast", "patches", nextPatch(INSTALLED), "core");
    mkdirSync(patched, { recursive: true });
    const server = await start("dev", { FAST_ADVISORY_FEED: feed });
    try {
      await Bun.sleep(500);
      const text = server.output();
      expect(text).toContain(
        `@fast/core ${INSTALLED} has a critical advisory (FAST-SHIELD-1); run fast patch`,
      );
      expect(text).toContain(
        `production ran a patched @fast/core ${nextPatch(INSTALLED)} that the lockfile lacks`,
      );
      expect(text.split("has a critical advisory").length - 1).toBe(1);
    } finally {
      await server.stop();
      rmSync(join(app, ".fast", "patches"), { recursive: true, force: true });
    }
  }, 120_000);
});

describe("shields: fast dev", () => {
  it("blocks the same way, and Studio's API lists the shields with their counts", async () => {
    const feed = await writeFeed([advisory()]);
    const server = await start("dev", { FAST_ADVISORY_FEED: feed });
    try {
      await checkBlocking(server);
      const res = await fetch(`${server.origin}/__studio/api/shields`);
      const { shields } = (await res.json()) as { shields: { shield: string; hits: number }[] };
      const first = shields.find((entry) => entry.shield === "FAST-SHIELD-1#1");
      expect(first?.hits).toBe(8);
      expect(shields.length).toBe(5);
    } finally {
      await server.stop();
    }
  }, 120_000);
});

describe("shields: under the supervisor", () => {
  it("in force before traffic, and listed in /__fast/health's local details", async () => {
    const feed = await writeFeed([advisory()]);
    const server = await start(
      "start",
      { FAST_ADVISORY_FEED: feed },
      'export default { validation: "optional", security: { autoPatch: { critical: true, code: true } } };\n',
    );
    try {
      await checkBlocking(server);
      const health = await fetch(
        `${server.origin.replace("localhost", "127.0.0.1")}/__fast/health`,
      );
      const body = (await health.json()) as { shields: { shield: string; hits: number }[] };
      expect(body.shields.find((entry) => entry.shield === "FAST-SHIELD-1#1")?.hits).toBe(8);
    } finally {
      await server.stop();
    }
  }, 120_000);
});
