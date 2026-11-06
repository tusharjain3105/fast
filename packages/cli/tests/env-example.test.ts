import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { envExampleText } from "../src/env-example";

// PRD-129 FR4: `fast env example` writes .env.example from env.ts; `--check` is for CI.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const SECRET = "value-that-must-never-be-written";

const ENV_TS = `import { defineEnv, number, oneOf, string, url } from "@fast/core/env";

export const env = defineEnv({
  server: {
    DATABASE_URL: url(),
    SESSION_SECRET: string(),
    PORT: number().default(3000),
    LOG_LEVEL: oneOf(["debug", "info"]).optional(),
  },
  client: {
    PUBLIC_API_URL: url().optional(),
  },
});
`;

const EXPECTED = `# The app's environment variables, written by \`fast env example\` from env.ts.
# Copy this file to .env and fill in the values. Edit env.ts, not this file, then run
# \`fast env example\` again.

# Server: read by server code only.

# url, required
DATABASE_URL=

# string, required
SESSION_SECRET=

# number, optional (env.ts has a default)
PORT=

# one of "debug", "info", optional
LOG_LEVEL=

# Client: inlined into the browser bundle at build. Never put a secret here.

# url, optional
PUBLIC_API_URL=
`;

let root: string;
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-env-example-")));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string, envTs: string | null): string {
  const app = join(root, name);
  mkdirSync(join(app, "routes"), { recursive: true });
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(join(app, "package.json"), JSON.stringify({ name, private: true }));
  if (envTs !== null) writeFileSync(join(app, "env.ts"), envTs);
  return app;
}

function runCli(args: string[], cwd: string): { code: number; output: string } {
  const env: Record<string, string | undefined> = {
    ...process.env,
    DATABASE_URL: SECRET,
    SESSION_SECRET: SECRET,
  };
  const result = Bun.spawnSync(["bun", CLI, ...args], { cwd, env, timeout: 60_000 });
  return {
    code: result.exitCode ?? -1,
    output: result.stdout.toString() + result.stderr.toString(),
  };
}

// ---------------------------------------------------------------------------
// Task 4: the file
// ---------------------------------------------------------------------------

describe("envExampleText(): .env.example from env.ts", () => {
  it("lists each key with its type and whether it is required, with no values", () => {
    expect(
      envExampleText([
        { key: "DATABASE_URL", side: "server", type: "url", required: true, hasDefault: false },
        {
          key: "SESSION_SECRET",
          side: "server",
          type: "string",
          required: true,
          hasDefault: false,
        },
        { key: "PORT", side: "server", type: "number", required: false, hasDefault: true },
        {
          key: "LOG_LEVEL",
          side: "server",
          type: 'one of "debug", "info"',
          required: false,
          hasDefault: false,
        },
        { key: "PUBLIC_API_URL", side: "client", type: "url", required: false, hasDefault: false },
      ]),
    ).toBe(EXPECTED);
  });

  it("an env.ts with no keys says so", () => {
    expect(envExampleText([])).toContain("# env.ts declares no variables yet.");
  });
});

// ---------------------------------------------------------------------------
// Task 4: the command
// ---------------------------------------------------------------------------

describe("fast env example: writes the file", () => {
  it("writes .env.example from env.ts, without any value from the environment", () => {
    const app = makeApp("writes", ENV_TS);
    const result = runCli(["env", "example"], app);
    expect(result.code, result.output).toBe(0);
    const written = readFileSync(join(app, ".env.example"), "utf8");
    expect(written).toBe(EXPECTED);
    expect(written).not.toContain(SECRET);
    expect(result.output).not.toContain(SECRET);
    expect(result.output).toContain("Wrote .env.example (5 variables)");
  }, 60_000);

  it("works while the environment is invalid: it documents, it does not check", () => {
    const app = makeApp(
      "invalid-env",
      ENV_TS.replace("PORT: number().default(3000)", "PORT: number()"),
    );
    const result = runCli(["env", "example"], app);
    expect(result.code, result.output).toBe(0);
    expect(readFileSync(join(app, ".env.example"), "utf8")).toContain("# number, required\nPORT=");
  }, 60_000);

  it("exits 1 without an env.ts", () => {
    const app = makeApp("no-env-ts", null);
    const result = runCli(["env", "example"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("No env.ts");
    expect(existsSync(join(app, ".env.example"))).toBe(false);
  }, 60_000);

  it("takes the app folder as an argument", () => {
    const app = makeApp("by-path", ENV_TS);
    const result = runCli(["env", "example", app], root);
    expect(result.code, result.output).toBe(0);
    expect(readFileSync(join(app, ".env.example"), "utf8")).toBe(EXPECTED);
  }, 60_000);
});

describe("fast env example --check: for CI", () => {
  it("passes when the file is up to date", () => {
    const app = makeApp("check-ok", ENV_TS);
    writeFileSync(join(app, ".env.example"), EXPECTED);
    const result = runCli(["env", "example", "--check"], app);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain(".env.example is up to date");
  }, 60_000);

  it("exits 1 when env.ts changed since, and leaves the file alone", () => {
    const app = makeApp("check-stale", ENV_TS.replace("    PORT: number().default(3000),\n", ""));
    writeFileSync(join(app, ".env.example"), EXPECTED);
    const result = runCli(["env", "example", "--check"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain(".env.example is out of date with env.ts");
    expect(result.output).toContain("fast env example");
    expect(readFileSync(join(app, ".env.example"), "utf8")).toBe(EXPECTED);
  }, 60_000);

  it("exits 1 when the file is missing", () => {
    const app = makeApp("check-missing", ENV_TS);
    const result = runCli(["env", "example", "--check"], app);
    expect(result.code, result.output).toBe(1);
  }, 60_000);
});

describe("fast env example: a broken env.ts", () => {
  it("exits 1 with its error", () => {
    const app = makeApp("throws", 'throw new Error("env.ts exploded");\n');
    const result = runCli(["env", "example"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("env.ts exploded");
  }, 60_000);
});
