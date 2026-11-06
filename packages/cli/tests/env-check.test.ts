import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createDotenvReloader, dotenvFiles, parseDotenv } from "../src/dotenv";
import { envOverlayScript, isDotenvFile } from "../src/env-check";

// PRD-129 FR2: fast dev and fast start check env.ts before any route loads.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const SECRET = "s3cr3t-value-never-printed";

const ENV_TS = `import { defineEnv, number, string, url } from "@fast/core/env";

export const env = defineEnv({
  server: {
    DATABASE_URL: url(),
    SESSION_SECRET: string(),
    WORKERS: number().default(2),
  },
  client: {
    PUBLIC_API_URL: url().optional(),
  },
});
`;

const PAGE = `import { env } from "../env";

export function loader(): { workers: number } {
  return { workers: env.WORKERS };
}

export default function Home({ data }: { data: { workers: number } }) {
  return <p>workers {data.workers}</p>;
}
`;

let root: string;
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-env-check-")));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string, files: Record<string, string>): string {
  const app = join(root, name);
  mkdirSync(join(app, "routes"), { recursive: true });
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

/** A child environment without the test runner's NODE_ENV and without the app's keys. */
function childEnv(extra: Record<string, string> = {}): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env, ...extra };
  delete env.NODE_ENV;
  for (const key of ["DATABASE_URL", "SESSION_SECRET", "WORKERS", "PUBLIC_API_URL"]) {
    if (!(key in extra)) delete env[key];
  }
  return env;
}

function runCli(
  args: string[],
  cwd: string,
  extra: Record<string, string> = {},
): { code: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, ...args], {
    cwd,
    env: childEnv(extra),
    timeout: 60_000,
  });
  return {
    code: result.exitCode ?? -1,
    output: result.stdout.toString() + result.stderr.toString(),
  };
}

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(app: string, command: "dev" | "start"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: app,
    env: childEnv(),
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

async function pollPage(url: string, until: (html: string) => boolean): Promise<string> {
  const deadline = Date.now() + 10_000;
  let html = "";
  while (Date.now() < deadline) {
    html = await (await fetch(url)).text();
    if (until(html)) return html;
    await Bun.sleep(100);
  }
  return html;
}

// ---------------------------------------------------------------------------
// Task 2: reading .env files again
// ---------------------------------------------------------------------------

describe("parseDotenv(): .env syntax", () => {
  it("reads keys, quotes, export and comments", () => {
    const parsed = parseDotenv(
      [
        "# a comment",
        "PLAIN=value # trailing",
        "export EXPORTED=yes",
        "SINGLE='a # b'",
        'DOUBLE="line\\nbreak"',
        "EMPTY=",
        "SPACED = padded ",
        "",
      ].join("\n"),
    );
    expect(parsed).toEqual({
      PLAIN: "value",
      EXPORTED: "yes",
      SINGLE: "a # b",
      DOUBLE: "line\nbreak",
      EMPTY: "",
      SPACED: "padded",
    });
  });

  it("expands $NAME and braced names from earlier keys and the environment", () => {
    // oxlint-disable-next-line no-template-curly-in-string -- a .env file's own syntax
    const parsed = parseDotenv("HOST=db\nURL=postgres://${HOST}:$PORT/app\nRAW='$HOST'", {
      PORT: "5432",
    });
    expect(parsed.URL).toBe("postgres://db:5432/app");
    expect(parsed.RAW).toBe("$HOST");
  });
});

describe("dotenvFiles(): the files Bun loads, lowest precedence first", () => {
  it("development by default, .env.local last", () => {
    expect(dotenvFiles(undefined)).toEqual([".env", ".env.development", ".env.local"]);
    expect(dotenvFiles("production")).toEqual([".env", ".env.production", ".env.local"]);
    expect(dotenvFiles("test")).toEqual([".env", ".env.test"]);
  });
});

describe("createDotenvReloader(): applies an edited .env to process.env", () => {
  it("updates file keys, removes deleted ones, and never overrides the shell", () => {
    const app = makeApp("reloader", { ".env": "A=1\nB=2\nSHELL_KEY=from-file\n" });
    const env: Record<string, string | undefined> = { A: "1", B: "2", SHELL_KEY: "from-shell" };
    const reload = createDotenvReloader(app, env);
    writeFileSync(join(app, ".env"), "A=10\nC=3\nSHELL_KEY=changed\n");
    reload();
    expect(env).toEqual({ A: "10", C: "3", SHELL_KEY: "from-shell" });
  });
});

describe("isDotenvFile(): what the dev watcher treats as an environment change", () => {
  it("matches .env files, not .env.example", () => {
    expect(isDotenvFile(".env")).toBe(true);
    expect(isDotenvFile(".env.local")).toBe(true);
    expect(isDotenvFile(".env.development")).toBe(true);
    expect(isDotenvFile(".env.example")).toBe(false);
    expect(isDotenvFile("lib/.env")).toBe(false);
    expect(isDotenvFile("env.ts")).toBe(false);
  });
});

describe("envOverlayScript(): the dev overlay", () => {
  it("shows the listing through the error overlay, escaped for a script", () => {
    const script = envOverlayScript("Environment is not valid (env.ts):\n  A   </script>");
    expect(script).toContain("__fastShowError");
    expect(script).toContain("Environment is not valid");
    expect(script).not.toContain("A   </script>");
    expect(script).toContain("\\u003c/script>");
  });
});

// ---------------------------------------------------------------------------
// Task 2: the startup check
// ---------------------------------------------------------------------------

const LISTING = [
  "Environment is not valid (env.ts):",
  "DATABASE_URL     missing, expected a URL",
  "SESSION_SECRET   missing, expected a string",
  "Set them in .env or the process environment. See .env.example.",
];

describe("fast start and fast dev: an invalid environment stops them", () => {
  for (const command of ["start", "dev"] as const) {
    it(`fast ${command} lists every problem and exits 1 before serving`, () => {
      const app = makeApp(`invalid-${command}`, { "env.ts": ENV_TS, "routes/index.tsx": PAGE });
      const result = runCli([command, "--port", "0"], app, { WORKERS: SECRET });
      expect(result.code, result.output).toBe(1);
      for (const line of LISTING) expect(result.output).toContain(line);
      expect(result.output).toContain("WORKERS          invalid, expected a number");
      expect(result.output).not.toContain(SECRET);
      expect(result.output).not.toContain("Server active");
    }, 60_000);
  }

  it("reads .env from the app folder", () => {
    const app = makeApp("dotenv-start", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      ".env": `DATABASE_URL=not a url\nSESSION_SECRET=${SECRET}\n`,
    });
    const result = runCli(["start", "--port", "0"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("DATABASE_URL   invalid, expected a URL");
    expect(result.output).not.toContain("SESSION_SECRET");
    expect(result.output).not.toContain(SECRET);
  }, 60_000);

  it("a validator that throws is listed without its error or the value", () => {
    const app = makeApp("throwing-validator", {
      "env.ts": `import { defineEnv } from "@fast/core/env";

export const env = defineEnv({
  server: {
    TOKEN: {
      "~standard": {
        version: 1,
        vendor: "custom",
        validate: (value: unknown) => {
          throw new Error("cannot parse " + String(value));
        },
      },
    },
  },
});
`,
      "routes/index.tsx": PAGE.replace("env.WORKERS", "1"),
    });
    const result = runCli(["start", "--port", "0"], app, { TOKEN: SECRET });
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("TOKEN   invalid (validator threw)");
    expect(result.output).not.toContain(SECRET);
    expect(result.output).not.toContain("cannot parse");
  }, 60_000);

  it("a broken env.ts stops the server with its error", () => {
    const app = makeApp("throws", {
      "env.ts": 'throw new Error("env.ts exploded");\n',
      "routes/index.tsx": PAGE,
    });
    const result = runCli(["start", "--port", "0"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("env.ts exploded");
  }, 60_000);
});

describe("fast dev: a valid environment", () => {
  it("serves, with the coerced values in server code", async () => {
    const app = makeApp("valid-start", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      ".env": `DATABASE_URL=postgres://localhost/app\nSESSION_SECRET=${SECRET}\nWORKERS=4\n`,
    });
    const server = await serve(app, "dev");
    try {
      const html = await (await fetch(server.origin + "/")).text();
      expect(html).toMatch(/workers (<!--[^>]*-->)?4/);
      expect(server.output()).not.toContain(SECRET);
    } finally {
      await server.stop();
    }
  }, 30_000);

  it("off switch: without env.ts, nothing is checked and process.env works as before", async () => {
    const app = makeApp("no-env-ts", {
      "routes/index.tsx":
        "export default function Home() {\n  return <p>plain {process.env.PLAIN_KEY}</p>;\n}\n",
    });
    const server = await serve(app, "dev");
    try {
      const html = await (await fetch(server.origin + "/")).text();
      expect(html).toContain("plain");
      expect(html).not.toContain("Environment is not valid");
    } finally {
      await server.stop();
    }
  }, 30_000);
});

describe("fast dev without env.ts: .env files are left to Bun", () => {
  it("reads no .env file itself: an unreadable one does not stop the server", async () => {
    const app = makeApp("no-env-ts-reader", {
      "routes/index.tsx": "export default function Home() {\n  return <p>plain</p>;\n}\n",
    });
    // A directory where a file is expected: reading it throws, so any read shows.
    mkdirSync(join(app, ".env.local"), { recursive: true });
    const server = await serve(app, "dev");
    try {
      expect(await (await fetch(server.origin + "/")).text()).toContain("plain");
      expect(server.output()).not.toContain("EISDIR");
    } finally {
      await server.stop();
    }
  }, 30_000);
});

describe("fast dev: an .env change re-runs the check into the overlay", () => {
  it("shows the listing on every page, then clears it once fixed", async () => {
    const app = makeApp("dev-overlay", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      "routes/about.tsx": "export default function About() {\n  return <p>about</p>;\n}\n",
      ".env": `DATABASE_URL=postgres://localhost/app\nSESSION_SECRET=${SECRET}\n`,
    });
    const server = await serve(app, "dev");
    try {
      const first = await (await fetch(server.origin + "/about")).text();
      expect(first).not.toContain("Environment is not valid");

      writeFileSync(join(app, ".env"), `DATABASE_URL=nope\nSESSION_SECRET=${SECRET}\n`);
      const broken = await pollPage(server.origin + "/about", (html) =>
        html.includes("Environment is not valid"),
      );
      expect(broken).toContain("__fastShowError");
      expect(broken).toContain("DATABASE_URL   invalid, expected a URL");
      expect(broken).not.toContain(SECRET);
      expect(server.output()).toContain("DATABASE_URL   invalid, expected a URL");
      expect(server.output()).not.toContain(SECRET);

      writeFileSync(join(app, ".env"), `DATABASE_URL=https://db.example\nSESSION_SECRET=x\n`);
      const fixed = await pollPage(
        server.origin + "/about",
        (html) => !html.includes("Environment is not valid"),
      );
      expect(fixed).not.toContain("Environment is not valid");
      expect(await (await fetch(server.origin + "/")).text()).toMatch(/workers (<!--[^>]*-->)?2/);
    } finally {
      await server.stop();
    }
  }, 40_000);

  it("an env.ts edit re-runs the check too", async () => {
    const app = makeApp("dev-env-ts-edit", {
      "env.ts": ENV_TS,
      "routes/index.tsx": PAGE,
      ".env": `DATABASE_URL=postgres://localhost/app\nSESSION_SECRET=${SECRET}\n`,
    });
    const server = await serve(app, "dev");
    try {
      expect(await (await fetch(server.origin + "/")).text()).not.toContain("Environment is not");
      writeFileSync(
        join(app, "env.ts"),
        ENV_TS.replace("WORKERS: number().default(2)", "WORKERS: number()"),
      );
      const broken = await pollPage(server.origin + "/", (html) =>
        html.includes("Environment is not valid"),
      );
      expect(broken, server.output()).toContain("WORKERS");
      expect(broken).toContain("missing, expected a number");
    } finally {
      await server.stop();
    }
  }, 40_000);
});

describe("fast build --compile: the binary checks env.ts first too", () => {
  it("lists every problem and exits 1", () => {
    const app = makeApp("binary", { "env.ts": ENV_TS, "routes/index.tsx": PAGE });
    const build = Bun.spawnSync(["bun", CLI, "build", "--compile", "--no-audit"], {
      cwd: app,
      env: childEnv(),
      timeout: 240_000,
    });
    expect(build.exitCode, build.stdout.toString() + build.stderr.toString()).toBe(0);
    const result = Bun.spawnSync([join(app, ".fast", "dist", "bin", "server-entry")], {
      cwd: app,
      env: childEnv({ PORT: "0", WORKERS: SECRET }),
      timeout: 60_000,
    });
    const output = result.stdout.toString() + result.stderr.toString();
    expect(result.exitCode, output).toBe(1);
    for (const line of LISTING) expect(output).toContain(line);
    expect(output).not.toContain(SECRET);
  }, 300_000);
});
