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
import { join, resolve } from "node:path";

// PRD-129 FR3: only client keys reach the browser, inlined at build; a server key read in
// browser code fails the build and the dev compile, naming the file, line and key.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const SECRET = "postgres://admin:hunter2-do-not-ship@db.internal/app";
const PUBLIC_URL = "https://api.public.example";

const ENV_TS = `import { defineEnv, string, url } from "@fast/core/env";

export const env = defineEnv({
  server: {
    DATABASE_URL: url(),
    SESSION_SECRET: string(),
  },
  client: {
    PUBLIC_API_URL: url(),
  },
});
`;

// The loader and the POST handler read server keys: both are server-only and stripped.
const PAGE = `import { env } from "../env";
import { helper } from "../lib/helper";

export async function loader(): Promise<{ db: boolean }> {
  return { db: env.DATABASE_URL.length > 0 };
}

export function POST(): Response {
  return new Response(env.SESSION_SECRET.slice(0, 0));
}

export default function Home({ data }: { data: { db: boolean } }) {
  return (
    <main>
      <a id="api" href={env.PUBLIC_API_URL}>{helper()}</a>
      <p>{data.db ? "db" : "none"}</p>
    </main>
  );
}
`;

const HELPER = `import { env } from "../env";

export function helper(): string {
  return \`api at \${env.PUBLIC_API_URL}\`;
}
`;

const LEAKY_PAGE = `import { env } from "../env";

export default function Leaky() {
  return <p>{env.DATABASE_URL}</p>;
}
`;

const LEAKY_HELPER = `import { env } from "../env";

export const secret = env.SESSION_SECRET;
`;

let root: string;
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-env-client-")));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string, files: Record<string, string>): string {
  const app = join(root, name);
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(join(app, "package.json"), JSON.stringify({ name, private: true }));
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(join(app, file, ".."), { recursive: true });
    writeFileSync(join(app, file), contents);
  }
  return app;
}

function childEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, ...extra };
  delete env.NODE_ENV;
  for (const key of ["DATABASE_URL", "SESSION_SECRET", "PUBLIC_API_URL"]) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

function build(app: string, extra: Record<string, string>): { code: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, "build"], {
    cwd: app,
    env: childEnv(extra),
    timeout: 120_000,
  });
  return {
    code: result.exitCode ?? -1,
    output: result.stdout.toString() + result.stderr.toString(),
  };
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

// ---------------------------------------------------------------------------
// Task 3: fast build
// ---------------------------------------------------------------------------

describe("fast build: the client boundary", () => {
  it("inlines client keys and never ships a server key's value", () => {
    const app = makeApp("inline", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      "lib/helper.ts": HELPER,
    });
    const result = build(app, {
      DATABASE_URL: SECRET,
      SESSION_SECRET: SECRET,
      PUBLIC_API_URL: PUBLIC_URL,
    });
    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toContain(SECRET);

    const client = filesUnder(join(app, ".fast", "dist", "client")).map((file) =>
      readFileSync(file, "utf8"),
    );
    const bundle = client.join("\n");
    expect(bundle).toContain(PUBLIC_URL);
    expect(bundle).not.toContain(SECRET);
    expect(bundle).not.toContain("hunter2");
    expect(bundle).not.toContain("DATABASE_URL");
    expect(bundle).not.toContain("SESSION_SECRET");
  }, 120_000);

  it("server keys need not exist on the build machine", () => {
    const app = makeApp("no-server-keys", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      "lib/helper.ts": HELPER,
    });
    const result = build(app, { PUBLIC_API_URL: PUBLIC_URL });
    expect(result.code, result.output).toBe(0);
  }, 120_000);

  it("a missing client key fails the build, listing it", () => {
    const app = makeApp("no-client-key", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      "lib/helper.ts": HELPER,
    });
    const result = build(app, {});
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("Environment is not valid (env.ts):");
    expect(result.output).toContain("PUBLIC_API_URL   missing, expected a URL");
    expect(result.output).not.toContain("DATABASE_URL");
  }, 120_000);

  it("a server key read in a component fails the build, naming file, line and key", () => {
    const app = makeApp("leaky-page", { "env.ts": ENV_TS, "routes/index.tsx": LEAKY_PAGE });
    const result = build(app, { PUBLIC_API_URL: PUBLIC_URL, DATABASE_URL: SECRET });
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("routes/index.tsx:4:14: env.DATABASE_URL is a server variable");
    expect(result.output).not.toContain(SECRET);
  }, 120_000);

  it("a server key read in a module the browser imports fails the build", () => {
    const app = makeApp("leaky-helper", {
      "env.ts": ENV_TS,
      "routes/index.tsx":
        'import { secret } from "../lib/leaky";\n\nexport default function Home() {\n  return <p>{secret}</p>;\n}\n',
      "lib/leaky.ts": LEAKY_HELPER,
    });
    const result = build(app, { PUBLIC_API_URL: PUBLIC_URL });
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("lib/leaky.ts:3:23: env.SESSION_SECRET is a server variable");
  }, 120_000);

  it("off switch: without env.ts, process.env reads compile as before", () => {
    const app = makeApp("no-env-ts", {
      "routes/index.tsx":
        "export default function Home() {\n  return <p>{String(process.env.NODE_ENV)}</p>;\n}\n",
    });
    const result = build(app, {});
    expect(result.code, result.output).toBe(0);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// Task 3: fast dev
// ---------------------------------------------------------------------------

interface Server {
  origin: string;
  stop: () => Promise<void>;
}

async function dev(app: string, extra: Record<string, string>): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
    cwd: app,
    env: childEnv(extra),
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
    throw new Error(`fast dev did not come up:\n${out}`);
  }
  return { origin: found, stop };
}

describe("fast dev: the client boundary", () => {
  it("serves modules with client keys inlined and env.ts as its client values", async () => {
    const app = makeApp("dev-inline", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      "routes/leaky.tsx": LEAKY_PAGE,
      "lib/helper.ts": HELPER,
      ".env": "A=hunter2\n",
      ".env.local": "A=hunter2\n",
      ".env.production": "A=hunter2\n",
      ".env.example": "A=hunter2\n",
    });
    const server = await dev(app, {
      DATABASE_URL: SECRET,
      SESSION_SECRET: SECRET,
      PUBLIC_API_URL: PUBLIC_URL,
    });
    try {
      const page = await (await fetch(`${server.origin}/routes/index.tsx`)).text();
      expect(page).toContain(PUBLIC_URL);
      expect(page).not.toContain("DATABASE_URL");

      const helper = await (await fetch(`${server.origin}/lib/helper.ts`)).text();
      expect(helper).toContain(PUBLIC_URL);

      const envModule = await (await fetch(`${server.origin}/env.ts`)).text();
      expect(envModule).toContain(PUBLIC_URL);
      expect(envModule).not.toContain(SECRET);
      expect(envModule).not.toContain("DATABASE_URL");

      // `A=hunter2` is valid JavaScript, so a served .env would carry it. The encoded and
      // traversal forms are in dotfile-serving.test.ts, which sends raw request lines.
      for (const path of ["/.env", "/.env.local", "/.env.production", "/.env.example"]) {
        const dotenv = await fetch(`${server.origin}${path}`);
        expect(dotenv.status, path).toBe(404);
        expect(await dotenv.text(), path).not.toContain("hunter2");
      }

      const leaky = await (await fetch(`${server.origin}/routes/leaky.tsx`)).text();
      expect(leaky).toStartWith("throw new Error(");
      expect(leaky).toContain("routes/leaky.tsx:4:14: env.DATABASE_URL is a server variable");
      expect(leaky).not.toContain(SECRET);
    } finally {
      await server.stop();
    }
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Review 3: every way to reach env from browser code ships no server value
// ---------------------------------------------------------------------------

// Shapes the compile check cannot or need not refuse: env.ts in the browser holds client keys only.
const SHAPES = `import { env } from "../env";
import * as config from "../env";
import { env as e } from "../env";

export function shapes(): string[] {
  const key = ["DATABASE", "URL"].join("_");
  const { PUBLIC_API_URL: api } = e;
  return [
    String((env as Record<string, unknown>)[key]),
    JSON.stringify(env),
    config.env.PUBLIC_API_URL,
    api,
  ];
}

export async function later(): Promise<unknown> {
  const loaded = await import("../env");
  return (loaded.env as Record<string, unknown>)["DATABASE_URL"];
}
`;

const SHAPES_PAGE = `import { later, shapes } from "../lib/shapes";

export default function Home() {
  return (
    <button
      onClick={() => {
        console.log(shapes());
        void later();
      }}
    >
      go
    </button>
  );
}
`;

describe("fast build and fast dev: no shape of reading env ships a server value", () => {
  const values = { DATABASE_URL: SECRET, SESSION_SECRET: SECRET, PUBLIC_API_URL: PUBLIC_URL };

  it("fast build: computed key, whole object, namespace, alias and dynamic import", () => {
    const app = makeApp("shapes-build", {
      "env.ts": ENV_TS,
      "routes/index.tsx": SHAPES_PAGE,
      "lib/shapes.ts": SHAPES,
    });
    const result = build(app, values);
    expect(result.code, result.output).toBe(0);
    const bundle = filesUnder(join(app, ".fast", "dist", "client"))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    expect(bundle).toContain(PUBLIC_URL);
    expect(bundle).not.toContain("hunter2");
    expect(bundle).not.toContain("SESSION_SECRET");
  }, 120_000);

  it("fast dev: the served modules carry no server value", async () => {
    const app = makeApp("shapes-dev", {
      "env.ts": ENV_TS,
      "routes/index.tsx": SHAPES_PAGE,
      "lib/shapes.ts": SHAPES,
    });
    const server = await dev(app, values);
    try {
      for (const path of ["/routes/index.tsx", "/lib/shapes.ts", "/env.ts"]) {
        const text = await (await fetch(`${server.origin}${path}`)).text();
        expect(text, path).not.toContain("hunter2");
        expect(text, path).not.toContain("SESSION_SECRET");
      }
    } finally {
      await server.stop();
    }
  }, 30_000);

  it("fast build fails on a server key read through a namespace import", () => {
    const app = makeApp("namespace-leak", {
      "env.ts": ENV_TS,
      "routes/index.tsx":
        'import * as config from "../env";\n\nexport default function Home() {\n  return <p>{config.env.DATABASE_URL}</p>;\n}\n',
    });
    const result = build(app, values);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("routes/index.tsx:4:14: env.DATABASE_URL is a server variable");
    expect(result.output).not.toContain("hunter2");
  }, 120_000);

  it("fast build fails on a browser module that re-exports env", () => {
    const app = makeApp("re-export", {
      "env.ts": ENV_TS,
      "lib/config.ts": 'export { env } from "../env";\n',
      "routes/index.tsx":
        'import { env } from "../lib/config";\n\nexport default function Home() {\n  return <p>{String(env.PUBLIC_API_URL)}</p>;\n}\n',
    });
    const result = build(app, values);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("lib/config.ts:1:10: re-exports env");
  }, 120_000);
});

// ---------------------------------------------------------------------------
// Review 5: a static page is rendered at build time, where server keys may be unset
// ---------------------------------------------------------------------------

const STATIC_LOADER_PAGE = `import { env } from "../env";

export const renderMode = "static";

export async function loader(): Promise<{ configured: boolean }> {
  return { configured: env.DATABASE_URL.length > 0 };
}

export default function About({ data }: { data: { configured: boolean } }) {
  return <p>{data.configured ? "configured" : "not configured"}</p>;
}
`;

const STATIC_IMPORT_PAGE = `import { databaseHost } from "../lib/db";

export const renderMode = "static";

export async function loader(): Promise<{ host: string }> {
  return { host: databaseHost() };
}

export default function About({ data }: { data: { host: string } }) {
  return <p>{data.host.length > 0 ? "configured" : "not configured"}</p>;
}
`;

const DB_MODULE = `import { env } from "../env";

const url = new URL(env.DATABASE_URL);

export function databaseHost(): string {
  return url.host;
}
`;

describe("fast build: a static page that reads a server key at build time", () => {
  it("fails, naming the page and the key, when the key is not set where fast build runs", () => {
    const app = makeApp("static-loader-unset", {
      "env.ts": ENV_TS,
      "routes/about.tsx": STATIC_LOADER_PAGE,
    });
    const result = build(app, { PUBLIC_API_URL: PUBLIC_URL });
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("/about: env.DATABASE_URL is a server variable");
    expect(result.output).toContain("not set where fast build runs");
  }, 120_000);

  it("fails the same way for a read while a module the page imports loads", () => {
    const app = makeApp("static-import-unset", {
      "env.ts": ENV_TS,
      "routes/about.tsx": STATIC_IMPORT_PAGE,
      "lib/db.ts": DB_MODULE,
    });
    const result = build(app, { PUBLIC_API_URL: PUBLIC_URL });
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("/about: env.DATABASE_URL is a server variable");
  }, 120_000);

  it("pre-renders when the key is set in the build environment", () => {
    const app = makeApp("static-loader-set", {
      "env.ts": ENV_TS,
      "routes/about.tsx": STATIC_LOADER_PAGE,
    });
    const result = build(app, { PUBLIC_API_URL: PUBLIC_URL, DATABASE_URL: SECRET });
    expect(result.code, result.output).toBe(0);
    const html = readFileSync(join(app, ".fast", "dist", "static", "about", "index.html"), "utf8");
    expect(html).toContain("configured");
    expect(html).not.toContain("not configured");
  }, 120_000);
});
