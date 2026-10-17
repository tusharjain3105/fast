import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { constantStateEnabled, sharedStateWarningEnabled } from "../src/dev-config";

// PRD-117: fast dev ignores a server write and warns once per write site; the
// constantState off switch keeps PRD-116's warning for module-level state.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const APP: Record<string, string> = {
  "stores/auth.store.ts": `import { state, store } from "@fast/core";

export const authMode = state("signup");
export const cart = store({ items: [] as string[] });
`,
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/login.tsx": `import { authMode } from "../stores/auth.store";

export default function Login() {
  authMode.value = "login";
  return <p>mode {authMode.value}</p>;
}
`,
  "routes/cart.tsx": `import { cart } from "../stores/auth.store";

export default function Cart() {
  cart.items.push("hat");
  return <p>cart {cart.items.length}</p>;
}
`,
  "routes/local.tsx": `import { state } from "@fast/core";

export default function Local() {
  const open = state(false);
  open.value = true;
  return <p>local {String(open.value)}</p>;
}
`,
  "routes/area/_layout.tsx": `import { state } from "@fast/core";

const visits = state(0);

export default function AreaLayout({ children }: { children?: unknown }) {
  visits.value = visits.peek() + 1;
  return <main>{children}</main>;
}
`,
  "routes/area/index.tsx": `export default function Area() { return <p>area</p>; }\n`,
  "routes/a.tsx": `import { url } from "@fast/core";

export default function A() { return <p>at {url.href}</p>; }
`,
  "routes/api/whereami.ts": `import { url } from "@fast/core";

export function GET() {
  return { href: url.href, query: url.query };
}
`,
};

function writeApp(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-shared-state-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ name: "shared-state", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

interface DevServer {
  origin: string;
  output(): string;
  stop(): Promise<void>;
}

async function startDev(dir: string): Promise<DevServer> {
  const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
    for await (const chunk of stream as ReadableStream<Uint8Array>) {
      out += decoder.decode(chunk);
    }
  });
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    proc.kill();
    throw new Error(`fast dev did not come up:\n${out}`);
  }
  return {
    origin: found,
    output: () => out,
    stop: async () => {
      proc.kill();
      await proc.exited;
      await Promise.all(reading);
    },
  };
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

// Output arrives on a pipe, so give a warning a moment to land after the response.
async function settle(): Promise<void> {
  await Bun.sleep(100);
}

// ---------------------------------------------------------------------------
// Task 1: the config switch
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Task 1: the config switches
// ---------------------------------------------------------------------------

describe("sharedStateWarningEnabled() - fast.config.ts dev.warnSharedState", () => {
  it("is on with no config, no dev key, or anything but false", () => {
    expect(sharedStateWarningEnabled(undefined)).toBe(true);
    expect(sharedStateWarningEnabled({})).toBe(true);
    expect(sharedStateWarningEnabled({ dev: {} })).toBe(true);
    expect(sharedStateWarningEnabled({ dev: { warnSharedState: true } })).toBe(true);
  });

  it("is off for dev: { warnSharedState: false }", () => {
    expect(sharedStateWarningEnabled({ dev: { warnSharedState: false } })).toBe(false);
  });
});

describe("constantStateEnabled() - fast.config.ts server.constantState (PRD-117)", () => {
  it("is on with no config, no server key, or true", () => {
    expect(constantStateEnabled(undefined)).toBe(true);
    expect(constantStateEnabled({})).toBe(true);
    expect(constantStateEnabled({ server: {} })).toBe(true);
    expect(constantStateEnabled({ server: { constantState: true } })).toBe(true);
  });

  it("is off for server: { constantState: false }", () => {
    expect(constantStateEnabled({ server: { constantState: false } })).toBe(false);
  });

  it("refuses anything but a boolean", () => {
    expect(() => constantStateEnabled({ server: { constantState: "no" } })).toThrow(
      "server.constantState must be true or false",
    );
  });
});

// ---------------------------------------------------------------------------
// Task 1: fast dev, constant server state (the default)
// ---------------------------------------------------------------------------

describe("fast dev - a page writing module-level state during a render (PRD-117)", () => {
  let dir: string;
  let dev: DevServer;

  beforeAll(async () => {
    dir = writeApp(APP);
    dev = await startDev(dir);
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("renders the initial value and warns once per write site, naming the line and the docs", async () => {
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${dev.origin}/login`);
      expect(res.status).toBe(200);
      expect(await res.text()).toMatch(/mode (<!--[^>]*-->)?signup/);
    }
    await settle();
    const out = dev.output();
    expect(count(out, "state() written on the server: the write is ignored")).toBe(1);
    expect(out).toMatch(/written at routes\/login\.tsx:4:\d+/);
    expect(out).toContain("docs/reactivity/server-and-shared-state.mdx");
    expect(out).not.toContain("Shared state() written during a server render");
  });

  it("ignores a store member write and names the member", async () => {
    const res = await fetch(`${dev.origin}/cart`);
    expect(await res.text()).toMatch(/cart (<!--[^>]*-->)?0/);
    await settle();
    const out = dev.output();
    expect(out).toMatch(/store\(\) member "items\.\d+" written at routes\/cart\.tsx:4:\d+/);
  });

  it("ignores a layout's write to its module-level state", async () => {
    expect((await fetch(`${dev.origin}/area`)).status).toBe(200);
    expect((await fetch(`${dev.origin}/area`)).status).toBe(200);
    await settle();
    const out = dev.output();
    expect(count(out, "written at routes/area/_layout.tsx:6:")).toBe(1);
  });

  it("an API handler with no middleware never reads the last page's url, and dev warns once", async () => {
    expect(await (await fetch(`${dev.origin}/a?token=secret`)).text()).toContain("/a?token=secret");
    for (let i = 0; i < 2; i++) {
      const reply = (await (await fetch(`${dev.origin}/api/whereami`)).json()) as {
        href: string;
        query: Record<string, string>;
      };
      expect(reply).toEqual({ href: "http://localhost/", query: {} });
    }
    await settle();
    const out = dev.output();
    expect(count(out, "url read on the server outside a page request")).toBe(1);
    expect(out).toMatch(/read at routes\/api\/whereami\.ts:4:\d+/);
    expect(out).toContain("ctx.url");
  });

  it("ignores a write to state the page creates itself, and warns", async () => {
    const res = await fetch(`${dev.origin}/local`);
    expect(await res.text()).toMatch(/local (<!--[^>]*-->)?false/);
    await settle();
    expect(dev.output()).toMatch(/written at routes\/local\.tsx:5:\d+/);
  });
});

describe("fast dev - dev: { warnSharedState: false }", () => {
  let dir: string;
  let dev: DevServer;

  beforeAll(async () => {
    dir = writeApp({
      ...APP,
      "fast.config.ts": `export default { dev: { warnSharedState: false } };\n`,
    });
    dev = await startDev(dir);
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("still ignores the write and stays silent", async () => {
    expect(await (await fetch(`${dev.origin}/login`)).text()).toMatch(/mode (<!--[^>]*-->)?signup/);
    expect((await fetch(`${dev.origin}/cart`)).status).toBe(200);
    await settle();
    expect(dev.output()).not.toContain("written on the server");
  });
});

// ---------------------------------------------------------------------------
// Task 1: the off switch keeps PRD-116's mutable server state and its warning
// ---------------------------------------------------------------------------

describe("fast dev - server: { constantState: false }", () => {
  let dir: string;
  let dev: DevServer;

  beforeAll(async () => {
    dir = writeApp({
      ...APP,
      "fast.config.ts": `export default { server: { constantState: false } };\n`,
    });
    dev = await startDev(dir);
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("applies the write and warns once, naming both lines and the docs", async () => {
    for (let i = 0; i < 3; i++) {
      const res = await fetch(`${dev.origin}/login`);
      expect(res.status).toBe(200);
      expect(await res.text()).toMatch(/mode (<!--[^>]*-->)?login/);
    }
    await settle();
    const out = dev.output();
    expect(count(out, "Shared state() written during a server render")).toBe(1);
    expect(out).toMatch(/state\(\) created at stores\/auth\.store\.ts:3:\d+/);
    expect(out).toMatch(/written at routes\/login\.tsx:4:\d+/);
    expect(out).toContain("docs/reactivity/server-and-shared-state.mdx");
    expect(out).not.toContain("written on the server: the write is ignored");
  });

  it("warns for a store member write", async () => {
    expect((await fetch(`${dev.origin}/cart`)).status).toBe(200);
    await settle();
    const out = dev.output();
    expect(count(out, "Shared store() written during a server render")).toBe(1);
    expect(out).toMatch(/store\(\) created at stores\/auth\.store\.ts:4:\d+/);
    expect(out).toMatch(/written at routes\/cart\.tsx:4:\d+/);
  });

  it("does not warn for state the page creates itself", async () => {
    const before = count(dev.output(), "written during a server render");
    const res = await fetch(`${dev.origin}/local`);
    expect(await res.text()).toMatch(/local (<!--[^>]*-->)?true/);
    await settle();
    expect(count(dev.output(), "written during a server render")).toBe(before);
  });
});
