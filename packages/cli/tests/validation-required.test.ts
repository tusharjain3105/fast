import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { isInvalidConfig, validateFastConfig } from "../src/config";
import { findServerModules } from "../src/rpc-modules";
import {
  createDevEndpointCheck,
  createEndpointCheck,
  endpointProblems,
  readValidationConfig,
  validationOverlayScript,
} from "../src/validation-check";

// PRD-145 task 4: validation: "required" (the default) fails fast build, and shows an
// overlay error in fast dev, for each endpoint that takes input without a schema.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const CORE_MODULES = join(REPO, "packages", "core", "node_modules");

const ZOD_ROUTE = `import { route } from "@fast/core/server";\nimport { z } from "zod";\n`;
const RPC = `import { rpc } from "@fast/core/server";\nimport { z } from "zod";\n`;

// One file per "takes input" case, and the cases that take none.
const ENDPOINTS: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/api/body.ts": `export function POST({ body }) { return { got: body ?? null }; }\n`,
  "routes/api/query.ts": `export function GET(ctx) { return { q: ctx.query.q ?? null }; }\n`,
  "routes/api/[id].ts": `export const GET = ({ params }) => ({ id: params.id });\n`,
  "routes/api/headers.ts": `export async function GET(ctx) { return { h: ctx.headers ?? null }; }\n`,
  "routes/api/passed.ts":
    `function helper(ctx) { return ctx.url.pathname; }\n` +
    `export function GET(ctx) { return helper(ctx); }\n`,
  "routes/api/none.ts":
    `export function GET() { return { ok: true }; }\n` +
    `export const POST = ({ request, url }) => ({ path: url.pathname, method: request.method });\n`,
  "routes/api/checked.ts":
    `${ZOD_ROUTE}export const POST = route({ body: z.object({ t: z.string() }) }, ({ body }) => body);\n` +
    `export const PUT = route({ body: z.object({ t: z.string() }) }, ({ body, query }) => [body, query]);\n`,
  "server/todos.server.ts":
    `${RPC}export const listTodos = rpc(async () => []);\n` +
    `export const addTodo = rpc(async (title: string) => title);\n` +
    `export const removeTodo = rpc(z.tuple([z.string()]), async (id) => id);\n`,
};

const EXPECTED = [
  `✗ routes/api/[id].ts: GET reads params but has no schema for it (validation: "required").\n` +
    `  Use route({ params: schema }, handler), e.g. route({ params: z.object({ id: z.string() }) }, handler), or set validation: "optional".`,
  `✗ routes/api/body.ts: POST reads body but has no schema for it (validation: "required").\n` +
    `  Use route({ body: schema }, handler), e.g. route({ body: z.object({ title: z.string() }) }, handler), or set validation: "optional".`,
  `✗ routes/api/checked.ts: PUT reads query but has no schema for it (validation: "required").\n` +
    `  Use route({ query: schema }, handler), e.g. route({ query: z.object({ q: z.string() }) }, handler), or set validation: "optional".`,
  `✗ routes/api/headers.ts: GET reads headers but has no schema for it (validation: "required").\n` +
    `  Use route({ headers: schema }, handler), e.g. route({ headers: z.object({ authorization: z.string() }) }, handler), or set validation: "optional".`,
  `✗ routes/api/passed.ts: GET passes its context to helper(), so Fast cannot tell whether it reads body, query, params or headers (validation: "required").\n` +
    `  Destructure what it uses, as GET({ request, locals }), or use route({ ... }, handler), or set validation: "optional".`,
  `✗ routes/api/query.ts: GET reads query but has no schema for it (validation: "required").\n` +
    `  Use route({ query: schema }, handler), e.g. route({ query: z.object({ q: z.string() }) }, handler), or set validation: "optional".`,
  `✗ server/todos.server.ts: addTodo takes arguments but has no schema (validation: "required").\n` +
    `  Use rpc(schema, fn), e.g. rpc(z.tuple([Draft]), fn), or set validation: "optional".`,
];

let root = "";
let app = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-validation-required-")));
  app = writeApp("app", ENDPOINTS);
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

function writeApp(name: string, files: Record<string, string>): string {
  const appDir = join(root, name);
  const write = (rel: string, body: string): void => {
    const full = join(appDir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(appDir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(appDir, "node_modules", "@fast", pkg));
  }
  symlinkSync(realpathSync(join(CORE_MODULES, "zod")), join(appDir, "node_modules", "zod"));
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  return appDir;
}

function withConfig(name: string, config: string): string {
  return writeApp(name, { ...ENDPOINTS, "fast.config.ts": `export default ${config};\n` });
}

function routeFiles(appDir: string): string[] {
  return Object.keys(ENDPOINTS)
    .filter((rel) => rel.startsWith("routes/"))
    .map((rel) => join(appDir, rel));
}

function build(appDir: string): { code: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: appDir, timeout: 120_000 });
  return {
    code: result.exitCode ?? -1,
    output: result.stdout.toString() + result.stderr.toString(),
  };
}

// ---------------------------------------------------------------------------
// Task 4: the check
// ---------------------------------------------------------------------------

describe("endpointProblems(): each endpoint that takes input without a schema", () => {
  it("names body, query, params and headers reads, ctx passed on whole, and rpc arguments", () => {
    const problems = endpointProblems(app, routeFiles(app), [join(app, "server/todos.server.ts")]);
    expect(problems.map((problem) => problem.text)).toEqual(EXPECTED);
  });

  it("names the file and export of each", () => {
    const problems = endpointProblems(app, routeFiles(app), [join(app, "server/todos.server.ts")]);
    expect(problems.map((problem) => `${problem.file}#${problem.name}`)).toEqual([
      "routes/api/[id].ts#GET",
      "routes/api/body.ts#POST",
      "routes/api/checked.ts#PUT",
      "routes/api/headers.ts#GET",
      "routes/api/passed.ts#GET",
      "routes/api/query.ts#GET",
      "server/todos.server.ts#addTodo",
    ]);
  });

  it("reads several parts in one message", () => {
    const dir = writeApp("two-parts", {
      "routes/api/x.ts": `export function POST({ body, query }) { return [body, query]; }\n`,
    });
    const [problem] = endpointProblems(dir, [join(dir, "routes/api/x.ts")], []);
    expect(problem?.text).toStartWith(
      `✗ routes/api/x.ts: POST reads body and query but has no schema for them (validation: "required").\n` +
        `  Use route({ body: schema, query: schema }, handler)`,
    );
  });

  it("an rpc() whose function cannot be read is named as maybe taking arguments", () => {
    const dir = writeApp("imported-fn", {
      "server/x.server.ts": `import { rpc } from "@fast/core/server";\nimport { impl } from "./impl";\nexport const run = rpc(impl);\n`,
    });
    const [problem] = endpointProblems(dir, [], [join(dir, "server/x.server.ts")]);
    expect(problem?.text).toBe(
      `✗ server/x.server.ts: run may take arguments (its function is imported from ./impl) but has no schema (validation: "required").\n` +
        `  Use rpc(schema, fn), e.g. rpc(z.tuple([Draft]), fn), or set validation: "optional".`,
    );
  });

  it("createEndpointCheck() reads a file again only when it changes", async () => {
    const dir = writeApp("cached", {
      "routes/api/x.ts": `export function GET() { return 1; }\n`,
    });
    const file = join(dir, "routes/api/x.ts");
    const check = createEndpointCheck(dir, () => ({ routes: [file], server: [] }));
    expect(check()).toEqual([]);
    await Bun.sleep(20);
    writeFileSync(file, `export function GET({ query }) { return query; }\n`);
    expect(check().map((problem) => problem.name)).toEqual(["GET"]);
  });
});

describe("endpointProblems(): review cases", () => {
  function problemsOf(name: string, files: Record<string, string>): string[] {
    const dir = writeApp(name, files);
    const all = Object.keys(files).map((rel) => join(dir, rel));
    return endpointProblems(
      dir,
      all.filter((file) => file.includes("/routes/")),
      all.filter((file) => file.endsWith(".server.ts")),
    ).map((problem) => problem.text.split("\n")[0] ?? "");
  }

  it("route() with no input schema around an unreadable handler is named; with one it is trusted", () => {
    expect(
      problemsOf("route-unreadable", {
        "routes/api/a.ts": `${ZOD_ROUTE}import { h } from "./h";\nexport const POST = route({}, h);\n`,
        "routes/api/b.ts": `${ZOD_ROUTE}import { h } from "./h";\nexport const POST = route({ body: z.object({}) }, h);\n`,
      }),
    ).toEqual([
      `✗ routes/api/a.ts: POST has no input schema in route(), and its handler is imported from ./h, so Fast cannot tell whether it reads body, query, params or headers (validation: "required").`,
    ]);
  });

  it("request.json() and request.formData() read body; request.headers does not", () => {
    expect(
      problemsOf("request-reads", {
        "routes/api/json.ts": `export async function POST({ request }) { return request.json(); }\n`,
        "routes/api/form.ts": `export async function POST(ctx) { return (await ctx.request.formData()).get("x"); }\n`,
        "routes/api/auth.ts": `export function GET({ request }) { return { auth: request.headers.get("authorization") }; }\n`,
      }),
    ).toEqual([
      `✗ routes/api/form.ts: POST reads body but has no schema for it (validation: "required").`,
      `✗ routes/api/json.ts: POST reads body but has no schema for it (validation: "required").`,
    ]);
  });

  // Form bodies follow-up: the body schema covers every way of reading the body, so a
  // no-JavaScript handler may keep reading request.formData() or .text() inside route().
  it("route({ body }) covers request.formData() and .text(); another schema does not", () => {
    expect(
      problemsOf("form-reads", {
        "routes/api/form.ts": `${ZOD_ROUTE}export const POST = route({ body: z.object({ name: z.string() }) }, async ({ request }) => (await request.formData()).get("name"));\n`,
        "routes/api/text.ts": `${ZOD_ROUTE}export const POST = route({ body: z.string() }, async (ctx) => ctx.request.text());\n`,
        "routes/api/both.ts": `${ZOD_ROUTE}export const POST = route({ body: z.object({ name: z.string() }) }, async ({ body, request }) => [body.name, (await request.formData()).get("name")]);\n`,
        "routes/api/query-only.ts": `${ZOD_ROUTE}export const POST = route({ query: z.object({}) }, async ({ request }) => (await request.formData()).get("name"));\n`,
      }),
    ).toEqual([
      `✗ routes/api/query-only.ts: POST reads body but has no schema for it (validation: "required").`,
    ]);
  });

  it("rpc(schema, fn, { response }) has a schema; rpc(fn, { response }) is read by its function", () => {
    const dir = writeApp("rpc-response", {
      "server/me.server.ts":
        `${RPC}const User = z.object({ id: z.string() });\n` +
        `export const me = rpc(z.tuple([z.string()]), async (id) => ({ id }), { response: User });\n` +
        `export const current = rpc(async () => ({ id: "u1" }), { response: User });\n` +
        `export const echo = rpc(async (id) => ({ id }), { response: User });\n`,
    });
    const problems = endpointProblems(dir, [], [join(dir, "server/me.server.ts")]);
    expect(problems.map((problem) => `${problem.file}#${problem.name}`)).toEqual([
      "server/me.server.ts#echo",
    ]);
  });

  it("rpc(handler, opts) with both imported cannot be told from rpc(schema, fn), so it is named", () => {
    const dir = writeApp("rpc-ambiguous", {
      "server/x.server.ts":
        `${RPC}import { handler, opts } from "./impl";\n` +
        `export const a = rpc(handler, opts);\n` +
        `export const b = rpc(handler, opts, undefined);\n` +
        `export const c = rpc(z.tuple([z.string()]), handler);\n`,
    });
    const problems = endpointProblems(dir, [], [join(dir, "server/x.server.ts")]);
    expect(problems.map((problem) => problem.text)).toEqual(
      ["a", "b"].map(
        (name) =>
          `✗ server/x.server.ts: ${name} may take arguments (Fast cannot tell rpc(schema, fn) from rpc(fn, options) here) but has no schema (validation: "required").\n` +
          `  Use rpc(schema, fn), e.g. rpc(z.tuple([Draft]), fn), or set validation: "optional".`,
      ),
    );
  });

  it("fast build under required accepts rpc(schema, fn, { response }) and rpc(fn, { response })", () => {
    const dir = writeApp("rpc-response-build", {
      "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
      "server/me.server.ts":
        `${RPC}const User = z.object({ id: z.string() });\n` +
        `export const me = rpc(z.tuple([z.string()]), async (id) => ({ id }), { response: User });\n` +
        `export const current = rpc(async () => ({ id: "u1" }), { response: User });\n`,
    });
    const result = build(dir);
    expect(result.output).not.toContain("✗");
    expect(result.code).toBe(0);
  });

  it("an rpc() whose function reads arguments takes arguments", () => {
    expect(
      problemsOf("rpc-arguments", {
        "server/a.server.ts": `import { rpc } from "@fast/core/server";\nexport const first = rpc(async function () { return arguments[0]; });\n`,
      }),
    ).toEqual([
      `✗ server/a.server.ts: first takes arguments but has no schema (validation: "required").`,
    ]);
  });

  it("a route file's default export is a page, not a handler, so it is not checked", () => {
    expect(
      problemsOf("default-page", {
        "routes/items/[id].tsx": `export default function Item({ params }) { return <p>{params.id}</p>; }\n`,
      }),
    ).toEqual([]);
  });
});

describe("createDevEndpointCheck(): fast dev's file listing", () => {
  function devApp(name: string): { dir: string; routes: string[]; clock: { at: number } } {
    const dir = writeApp(name, {
      "routes/api/a.ts": `export function POST({ body }) { return body; }\n`,
    });
    return { dir, routes: [join(dir, "routes/api/a.ts")], clock: { at: 0 } };
  }

  it("a fixed file clears its error; a new route file appears", async () => {
    const app = devApp("dev-list-routes");
    const dev = createDevEndpointCheck({
      projectPath: app.dir,
      routeFiles: () => app.routes,
      now: () => app.clock.at,
    });
    expect(dev.check().map((problem) => problem.file)).toEqual(["routes/api/a.ts"]);
    await Bun.sleep(20);
    writeFileSync(app.routes[0] ?? "", `export function POST() { return 1; }\n`);
    expect(dev.check()).toEqual([]);
    const added = join(app.dir, "routes/api/b.ts");
    writeFileSync(added, `export function GET({ query }) { return query; }\n`);
    app.routes.push(added);
    expect(dev.check().map((problem) => problem.file)).toEqual(["routes/api/b.ts"]);
  });

  it("a new server module outside routes appears once the list is 30 s old, or on invalidate()", () => {
    const app = devApp("dev-list-server");
    let listings = 0;
    const dev = createDevEndpointCheck({
      projectPath: app.dir,
      routeFiles: () => [],
      listServerModules: (projectPath) => {
        listings++;
        return findServerModules(projectPath);
      },
      now: () => app.clock.at,
    });
    expect(dev.check()).toEqual([]);
    const file = join(app.dir, "src/lib/x.server.ts");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      `import { rpc } from "@fast/core/server";\nexport const x = rpc(async (a) => a);\n`,
    );

    app.clock.at = 29_999;
    expect(dev.check()).toEqual([]);
    expect(listings).toBe(1);

    app.clock.at = 30_000;
    expect(dev.check().map((problem) => `${problem.file}#${problem.name}`)).toEqual([
      "src/lib/x.server.ts#x",
    ]);
    expect(listings).toBe(2);

    rmSync(file);
    dev.invalidate();
    expect(dev.check()).toEqual([]);
    expect(listings).toBe(3);
  });
});

describe("readValidationConfig(): the setting", () => {
  it("defaults to required with response schemas", () => {
    expect(readValidationConfig(undefined)).toEqual({ mode: "required", responses: true });
  });

  it("reads each form", () => {
    expect(readValidationConfig("optional")).toEqual({ mode: "optional", responses: true });
    expect(readValidationConfig(false)).toEqual({ mode: false, responses: true });
    expect(readValidationConfig({ responses: false })).toEqual({
      mode: "required",
      responses: false,
    });
  });
});

describe("validateFastConfig(): validation", () => {
  function messageOf(config: unknown): string {
    try {
      validateFastConfig(config, root);
    } catch (e) {
      expect(isInvalidConfig(e)).toBe(true);
      return e instanceof Error ? e.message : String(e);
    }
    return "";
  }

  it("accepts required, optional, false and { responses }", () => {
    for (const validation of ["required", "optional", false, { responses: false }, {}]) {
      expect(messageOf({ validation })).toBe("");
    }
  });

  it("refuses other values, naming what it takes", () => {
    expect(messageOf({ validation: true })).toBe(
      'fast.config.ts: validation must be "required", "optional", false or { responses: false }, not true.',
    );
    expect(messageOf({ validation: "strict" })).toBe(
      'fast.config.ts: validation must be "required", "optional", false or { responses: false }, not "strict".',
    );
    expect(messageOf({ validation: { responses: "no" } })).toBe(
      'fast.config.ts: validation.responses must be true or false, not "no".',
    );
    expect(messageOf({ validation: { response: false } })).toBe(
      'fast.config.ts: unknown key "validation.response". Did you mean "validation.responses"?',
    );
  });
});

describe("validationOverlayScript(): the dev overlay", () => {
  it("is empty with no problems", () => {
    expect(validationOverlayScript([])).toBe("");
  });

  it("shows each problem through the dev error overlay, escaped for a script", () => {
    const script = validationOverlayScript([
      { file: "routes/a.ts", name: "GET", text: "✗ routes/a.ts: GET reads </script>" },
    ]);
    expect(script).toContain("__fastShowError");
    expect(script).toContain("Input without a schema");
    expect(script).not.toContain("GET reads </script>");
    expect(script).toContain("\\u003c/script>");
  });
});

// ---------------------------------------------------------------------------
// Task 4: fast build and fast dev
// ---------------------------------------------------------------------------

describe("fast build: validation", () => {
  it("required (the default): exits 1 and prints each problem in the PRD's format", () => {
    const result = build(app);
    expect(result.code, result.output).toBe(1);
    for (const line of EXPECTED) expect(result.output).toContain(line);
    expect(result.output).toContain("7 endpoints take input without a schema");
  }, 120_000);

  it("{ responses: false } keeps input required", () => {
    const result = build(withConfig("responses-off", "{ validation: { responses: false } }"));
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("addTodo takes arguments but has no schema");
  }, 120_000);

  for (const mode of [`"optional"`, "false"]) {
    it(`${mode}: builds, naming nothing`, () => {
      const result = build(withConfig(`mode-${mode.replace(/"/g, "")}`, `{ validation: ${mode} }`));
      expect(result.code, result.output).toBe(0);
      expect(result.output).not.toContain("has no schema");
    }, 120_000);
  }
});

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function dev(appDir: string, command: "dev" | "start" = "dev"): Promise<Server> {
  // As a deploy runs it: bun test's NODE_ENV=test would keep fast start out of production.
  const env = { ...process.env };
  delete env.NODE_ENV;
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: appDir,
    env,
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

describe("fast dev: validation", () => {
  it("required: the terminal names each problem and every page shows the overlay", async () => {
    const server = await dev(app);
    try {
      const html = await (await fetch(server.origin + "/")).text();
      expect(html).toContain("__fastShowError");
      expect(html).toContain("addTodo takes arguments but has no schema");
      expect(html).toContain("routes/api/body.ts: POST reads body");
      for (const line of EXPECTED) expect(server.output()).toContain(line);
      // The endpoint still answers: dev reports, it does not refuse.
      const response = await fetch(server.origin + "/api/query?q=hi");
      expect(await response.json()).toEqual({ q: "hi" });
    } finally {
      await server.stop();
    }
  }, 30_000);

  it("optional: no overlay and nothing named", async () => {
    const server = await dev(withConfig("dev-optional", `{ validation: "optional" }`));
    try {
      const html = await (await fetch(server.origin + "/")).text();
      expect(html).not.toContain("Input without a schema");
      expect(server.output()).not.toContain("has no schema");
    } finally {
      await server.stop();
    }
  }, 30_000);
});

describe("fast start: validation: false", () => {
  it("sends a field the response schema does not declare", async () => {
    const dir = writeApp("false-start", {
      "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
      "routes/api/me.ts":
        `${ZOD_ROUTE}export const GET = route({ response: z.object({ id: z.string() }) }, () => ` +
        `({ id: "u1", passwordHash: "argon2$secret" }));\n`,
      "fast.config.ts": `export default { validation: false };\n`,
    });
    const built = build(dir);
    expect(built.code, built.output).toBe(0);
    const server = await dev(dir, "start");
    try {
      const response = await fetch(server.origin + "/api/me");
      expect(await response.json()).toEqual({ id: "u1", passwordHash: "argon2$secret" });
    } finally {
      await server.stop();
    }
  }, 120_000);
});
