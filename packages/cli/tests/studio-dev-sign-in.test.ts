// PRD-154 step 4: "Viewing as" signs Studio's app frame in as a dev user through an endpoint that
// exists only in `fast dev` under `fast studio`, takes a one-time ticket only Studio can mint,
// and only from Studio's origins. Unit tests of the ticket and the handler, then the endpoint on
// a real `fast dev`, and its absence from `fast build` output and `fast start`.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { createSignInHandler, framedCookie, SIGN_IN_PATH } from "../src/studio/dev-sign-in";
import { devUserEmail, mintTicket, SIGN_IN_KEY_ENV, signInKey } from "../src/studio/dev-users";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const STUDIO = "http://127.0.0.1:4700";
const KEY = signInKey("a".repeat(43));

function signIn(ticket: string, o: { origin?: string | null; next?: string } = {}): Request {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (o.origin !== null) headers.origin = o.origin ?? STUDIO;
  return new Request(`http://localhost:5000${SIGN_IN_PATH}`, {
    method: "POST",
    headers,
    body: new URLSearchParams({ ticket, next: o.next ?? "/todos" }).toString(),
  });
}

/** The handler's answer for a path it owns. */
async function run(answer: Promise<Response> | null): Promise<Response> {
  if (answer === null) throw new Error("the handler did not take the request");
  return answer;
}

// ---------------------------------------------------------------------------
// Task 4: tickets and the handler
// ---------------------------------------------------------------------------

describe("dev-sign-in: tickets", () => {
  it("devUserEmail: one reserved-domain address per role, refusing anything but a role name", () => {
    expect(devUserEmail("buyer")).toBe("buyer@studio.invalid");
    expect(() => devUserEmail("Buyer")).toThrow();
    expect(() => devUserEmail("a@b")).toThrow();
    expect(() => devUserEmail("")).toThrow();
  });

  it("signInKey: derived from Studio's token, never the token itself", () => {
    const token = "t".repeat(43);
    expect(signInKey(token)).not.toContain(token);
    expect(signInKey(token)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(signInKey(token)).not.toBe(signInKey("u".repeat(43)));
  });

  it("framedCookie: makes a cookie a partitioned third-party one, whatever it said before", () => {
    expect(framedCookie("fast-csrf=x; Path=/; HttpOnly; SameSite=Lax")).toBe(
      "fast-csrf=x; Path=/; HttpOnly; Secure; SameSite=None; Partitioned",
    );
    expect(framedCookie("a=1; secure; samesite=strict")).toBe(
      "a=1; Secure; SameSite=None; Partitioned",
    );
  });
});

describe("dev-sign-in: the handler", () => {
  it("signs in: 303 to the next path with the user cookie, partitioned", async () => {
    const handle = createSignInHandler({ key: KEY, origins: [STUDIO] });
    const res = await run(handle(signIn(mintTicket(KEY, "buyer"))));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/todos");
    expect(res.headers.get("set-cookie")).toBe(
      "user=buyer%40studio.invalid; Path=/; HttpOnly; Secure; SameSite=None; Partitioned",
    );
  });

  it("signs out for Everyone: the cookie is cleared", async () => {
    const handle = createSignInHandler({ key: KEY, origins: [STUDIO] });
    const res = await run(handle(signIn(mintTicket(KEY, null))));
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toContain("user=; Path=/; HttpOnly; Max-Age=0");
  });

  it("refuses another origin, no origin, a GET, and a body too large", async () => {
    const handle = createSignInHandler({ key: KEY, origins: [STUDIO] });
    const other = await run(
      handle(signIn(mintTicket(KEY, "buyer"), { origin: "http://evil.test" })),
    );
    expect(other.status).toBe(403);
    const none = await run(handle(signIn(mintTicket(KEY, "buyer"), { origin: null })));
    expect(none.status).toBe(403);
    const get = await run(handle(new Request(`http://localhost:5000${SIGN_IN_PATH}`)));
    expect(get.status).toBe(405);
    const big = await run(
      handle(
        new Request(`http://localhost:5000${SIGN_IN_PATH}`, {
          method: "POST",
          headers: { origin: STUDIO },
          body: "x".repeat(10_000),
        }),
      ),
    );
    expect(big.status).toBe(413);
  });

  it("refuses a ticket signed with another key, a forged role, a replay and an expired one", async () => {
    const handle = createSignInHandler({ key: KEY, origins: [STUDIO] });
    const foreign = await run(handle(signIn(mintTicket(signInKey("b".repeat(43)), "admin"))));
    expect(foreign.status).toBe(403);
    const ticket = mintTicket(KEY, "buyer");
    const [payload = "", mac = ""] = ticket.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), r: "admin" }),
    ).toString("base64url");
    expect((await run(handle(signIn(`${forged}.${mac}`)))).status).toBe(403);
    expect((await run(handle(signIn(ticket)))).status).toBe(303);
    expect((await run(handle(signIn(ticket)))).status).toBe(403);
    let clock = Date.now();
    const late = createSignInHandler({ key: KEY, origins: [STUDIO], now: () => clock });
    const old = mintTicket(KEY, "buyer", clock);
    clock += 61_000;
    expect((await run(late(signIn(old)))).status).toBe(403);
  });

  it("lands only on a path of the app itself", async () => {
    const handle = createSignInHandler({ key: KEY, origins: [STUDIO] });
    for (const next of ["//evil.test/x", "https://evil.test", "/\\evil.test", "javascript:1"]) {
      const res = await run(handle(signIn(mintTicket(KEY, "buyer"), { next })));
      expect(res.headers.get("location")).toBe("/");
    }
  });

  it("is not there without a key, and answers no other path", () => {
    expect(createSignInHandler({ key: null, origins: [STUDIO] })(signIn("x"))).toBeNull();
    const handle = createSignInHandler({ key: KEY, origins: [STUDIO] });
    expect(handle(new Request("http://localhost:5000/todos"))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 4: on a real dev server, and never in a production build
// ---------------------------------------------------------------------------

let root = "";

function writeApp(name = "app"): string {
  const appDir = join(root, name);
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "signin", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    "routes/index.tsx":
      'import { Fast } from "@fast/core/server";\nexport default function Home() { return <p>home</p>; }\n',
    "routes/whoami.ts":
      'export function GET({ request }) { return { cookie: request.headers.get("cookie") }; }\n',
  };
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(appDir, rel)), { recursive: true });
    writeFileSync(join(appDir, rel), body);
  }
  mkdirSync(join(appDir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(appDir, "node_modules", "@fast", pkg));
  }
  return appDir;
}

async function serve(
  appDir: string,
  command: "dev" | "start",
  env: Record<string, string>,
): Promise<{ origin: string; stop: () => Promise<void> }> {
  const base = { ...process.env, ...env };
  delete base.NODE_ENV;
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: appDir,
    env: base,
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

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((rel) => join(dir, rel))
    .filter((path) => statSync(path).isFile());
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-sign-in-")));
});

afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

describe("dev-sign-in: under fast studio's fast dev", () => {
  it("signs the app in from Studio's origin, refuses others, and frames the app's own cookies", async () => {
    const appDir = writeApp();
    const server = await serve(appDir, "dev", {
      FAST_STUDIO_ORIGINS: STUDIO,
      [SIGN_IN_KEY_ENV]: KEY,
    });
    try {
      const post = (ticket: string, origin: string): Promise<Response> =>
        fetch(`${server.origin}${SIGN_IN_PATH}`, {
          method: "POST",
          redirect: "manual",
          headers: { origin, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ ticket, next: "/whoami" }).toString(),
        });
      const ok = await post(mintTicket(KEY, "seller"), STUDIO);
      expect(ok.status).toBe(303);
      const cookie = ok.headers.get("set-cookie") ?? "";
      expect(cookie).toContain("user=seller%40studio.invalid");
      expect(cookie).toContain("Partitioned");
      const who = await fetch(`${server.origin}/whoami`, {
        headers: { cookie: "user=seller%40studio.invalid" },
      });
      expect(await who.json()).toEqual({ cookie: "user=seller%40studio.invalid" });
      expect((await post(mintTicket(KEY, "seller"), "http://localhost:9999")).status).toBe(403);
      expect((await post(mintTicket(signInKey("z".repeat(43)), "admin"), STUDIO)).status).toBe(403);
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("plain fast dev (no Studio) has no such endpoint", async () => {
    const appDir = join(root, "app");
    const server = await serve(appDir, "dev", { [SIGN_IN_KEY_ENV]: KEY });
    try {
      const res = await fetch(`${server.origin}${SIGN_IN_PATH}`, {
        method: "POST",
        redirect: "manual",
        headers: { origin: STUDIO, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ticket: mintTicket(KEY, "buyer") }).toString(),
      });
      expect(res.status).not.toBe(303);
      expect(res.headers.get("set-cookie") ?? "").not.toContain("studio.invalid");
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("fast build output never holds it, and fast start answers no sign-in even with Studio's env", async () => {
    // A fresh app: the build's own output, not what an earlier dev run left in .fast.
    const appDir = writeApp("built");
    const built = Bun.spawnSync(["bun", CLI, "build"], {
      cwd: appDir,
      env: { ...process.env, FAST_STUDIO_ORIGINS: STUDIO, [SIGN_IN_KEY_ENV]: KEY },
    });
    expect(built.exitCode).toBe(0);
    for (const file of filesUnder(join(appDir, ".fast"))) {
      if (file.includes(`${join(appDir, ".fast", "types")}`)) continue;
      const text = readFileSync(file, "latin1");
      expect(text.includes(SIGN_IN_PATH)).toBe(false);
      expect(text.includes("Only Fast Studio signs the app in")).toBe(false);
    }
    const server = await serve(appDir, "start", {
      FAST_STUDIO_ORIGINS: STUDIO,
      [SIGN_IN_KEY_ENV]: KEY,
    });
    try {
      const res = await fetch(`${server.origin}${SIGN_IN_PATH}`, {
        method: "POST",
        redirect: "manual",
        headers: { origin: STUDIO, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ ticket: mintTicket(KEY, "admin") }).toString(),
      });
      expect(res.status).not.toBe(303);
      expect(res.headers.get("set-cookie") ?? "").not.toContain("user=");
    } finally {
      await server.stop();
    }
  }, 120_000);
});
