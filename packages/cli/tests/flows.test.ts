import { afterEach, beforeEach, describe, expect, it } from "bun:test";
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
import { dirname, join, resolve } from "node:path";

import {
  findFlowFiles,
  flowsEnabled,
  flowsPinning,
  flowsPubsub,
  readFlowBundles,
  runFlowsCommand,
  startFlows,
  writeFlowBundles,
} from "../src/flows";

// PRD-149 task 3: fast dev and fast start find flows/**/*.flow.ts, start the runner only
// when there is one, and a timer due while the server was down fires on the next start.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let dir: string;

function write(rel: string, body: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-flows-")));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: discovery and the off switch
// ---------------------------------------------------------------------------

describe("findFlowFiles(): discovery", () => {
  it("finds *.flow.ts at any depth under flows/, sorted", () => {
    write("flows/login.flow.ts", "");
    write("flows/billing/deep/order.flow.ts", "");
    write("flows/helpers.ts", "");
    write("flows/notes.flow.md", "");
    write("routes/inline.flow.ts", "");
    write("flows/node_modules/pkg/x.flow.ts", "");
    expect(findFlowFiles(dir)).toEqual([
      join(dir, "flows/billing/deep/order.flow.ts"),
      join(dir, "flows/login.flow.ts"),
    ]);
  });

  it("no flows/ folder: nothing", () => {
    expect(findFlowFiles(dir)).toEqual([]);
  });
});

describe("flowsEnabled(): the off switch", () => {
  it("on unless fast.config.ts says flows: false", () => {
    expect(flowsEnabled(undefined)).toBe(true);
    expect(flowsEnabled({})).toBe(true);
    expect(flowsEnabled({ flows: true })).toBe(true);
    expect(flowsEnabled({ flows: false })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: the runner in fast dev and fast start
// ---------------------------------------------------------------------------

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<number>;
}

async function serve(command: "dev" | "start"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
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
  const stop = async (): Promise<number> => {
    proc.kill("SIGTERM");
    const code = await proc.exited;
    await reading;
    return code;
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

function writeApp(files: Record<string, string>): void {
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "flows-app", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  write("routes/index.tsx", "export default function Home() { return <p>home</p>; }\n");
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  // The routes that start and step runs read query through plain handlers; PRD-145's
  // schema requirement is not what these tests are about.
  write(
    "fast.config.ts",
    (files["fast.config.ts"] ?? "export default {};\n").replace(
      "export default {",
      'export default { validation: "optional",',
    ),
  );
}

// An effect-only timer two seconds after start, writing the run's data to fired.txt.
const REMIND_FLOW =
  `import { appendFileSync } from "node:fs";\n` +
  `import { join } from "node:path";\n` +
  `import { flow } from "@fast/core/flow";\n` +
  `export const remind = flow("remind", {\n` +
  `  per: ({ id }: { id: string }) => id,\n` +
  `  initial: "waiting",\n` +
  `  effects: {\n` +
  `    ping: ({ id }: { id: string }) => appendFileSync(join(process.cwd(), "fired.txt"), id + "\\n"),\n` +
  `  },\n` +
  `  states: { waiting: { after: { "2s": { effect: "ping" } } } },\n` +
  `});\n`;

const START_ROUTE =
  `import { remind } from "../../flows/deep/nested/remind.flow";\n` +
  `export async function GET() {\n` +
  `  const run = await remind.start({ id: "r1" });\n` +
  `  return { id: run.id, state: run.state };\n` +
  `}\n`;

function fired(): string {
  const file = join(dir, "fired.txt");
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await Bun.sleep(50);
  }
  return check();
}

describe("fast dev and fast start: the flow runner", () => {
  it("no flows: no runner and no flows database", async () => {
    writeApp({});
    const server = await serve("dev");
    const home = await fetch(`${server.origin}/`);
    expect(home.status).toBe(200);
    await server.stop();
    expect(server.output()).not.toContain("Flows:");
    expect(existsSync(join(dir, ".fast", "flows.db"))).toBe(false);
  });

  it("flows: false in fast.config.ts: flow files are not loaded and no runner starts", async () => {
    writeApp({
      "fast.config.ts": "export default { flows: false };\n",
      "flows/deep/nested/remind.flow.ts": `throw new Error("loaded");\n`,
    });
    const server = await serve("dev");
    await server.stop();
    expect(server.output()).not.toContain("Flows:");
    expect(server.output()).not.toContain("loaded");
    expect(existsSync(join(dir, ".fast", "flows.db"))).toBe(false);
  });

  it("fast dev: a nested flow file is found and its timer fires", async () => {
    writeApp({
      "flows/deep/nested/remind.flow.ts": REMIND_FLOW,
      "routes/api/start.ts": START_ROUTE,
    });
    const server = await serve("dev");
    expect(server.output()).toContain("Flows: 1 flow (remind), runner started");
    const started = await fetch(`${server.origin}/api/start`);
    expect(await started.json()).toMatchObject({ state: "waiting" });
    expect(await waitFor(() => fired() === "r1\n", 6000)).toBe(true);
    await server.stop();
  }, 20_000);

  it("fast start: a timer due while the server was down fires after the restart", async () => {
    writeApp({
      "flows/deep/nested/remind.flow.ts": REMIND_FLOW,
      "routes/api/start.ts": START_ROUTE,
    });
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
    expect(built.exitCode).toBe(0);

    const first = await serve("start");
    expect(first.output()).toContain("Flows: 1 flow (remind), runner started");
    const started = await fetch(`${first.origin}/api/start`);
    expect(started.status).toBe(200);
    await first.stop();
    expect(fired()).toBe("");

    await Bun.sleep(2500);
    expect(fired()).toBe("");
    const second = await serve("start");
    expect(await waitFor(() => fired() === "r1\n", 6000)).toBe(true);
    await second.stop();
    expect(fired()).toBe("r1\n");
  }, 40_000);
});

// ---------------------------------------------------------------------------
// Task 4: pinned versions, upgrade and the start-time refusal
// ---------------------------------------------------------------------------

describe("flowsPinning(): the config off switch", () => {
  it("on unless fast.config.ts says flows: { pin: false }; flows: false still works", () => {
    expect(flowsPinning(undefined)).toBe(true);
    expect(flowsPinning({ flows: true })).toBe(true);
    expect(flowsPinning({ flows: {} })).toBe(true);
    expect(flowsPinning({ flows: { pin: true } })).toBe(true);
    expect(flowsPinning({ flows: { pin: false } })).toBe(false);
    expect(flowsEnabled({ flows: { pin: false } })).toBe(true);
    expect(flowsEnabled({ flows: false })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PRD-150 task 3: flows.pubsub shares live updates between processes
// ---------------------------------------------------------------------------

// Imported by path: startFlows() runs in this process, beside this file's registry.
const PING_FLOW =
  `import { flow } from ${JSON.stringify(join(REPO, "packages", "core", "src", "flow"))};\n` +
  `export const ping = flow("ping", { initial: "a", states: { a: {} } });\n`;

describe("flowsPubsub(): live updates across processes", () => {
  const bridge = {
    publish: async () => undefined,
    subscribe: async () => async () => undefined,
  };

  it("unset: null, so live updates stay in this process", () => {
    expect(flowsPubsub(undefined)).toBeNull();
    expect(flowsPubsub({ flows: true })).toBeNull();
    expect(flowsPubsub({ flows: { pin: false } })).toBeNull();
  });

  it("an object with publish() and subscribe() is the bridge; anything else is refused", () => {
    expect(flowsPubsub({ flows: { pubsub: bridge } })).toBe(bridge);
    expect(() => flowsPubsub({ flows: { pubsub: { publish: () => undefined } } })).toThrow(
      /publish\(\) and subscribe\(\)/,
    );
  });

  it("startFlows() joins the bridge's channel and leaves it on stop", async () => {
    write("flows/ping.flow.ts", PING_FLOW);
    const channels: string[] = [];
    let left = 0;
    const runtime = await startFlows({
      projectPath: dir,
      config: {
        flows: {
          pin: false,
          pubsub: {
            publish: async () => undefined,
            subscribe: async (channel: string) => {
              channels.push(channel);
              return async () => {
                left += 1;
              };
            },
          },
        },
      },
      mode: "dev",
    });
    expect(channels).toEqual(["fast:flow-live"]);
    await runtime?.stop();
    expect(left).toBe(1);
  });
});

describe("runFlowsCommand(): arguments", () => {
  async function run(args: string[]): Promise<{ code: number; out: string }> {
    let out = "";
    const code = await runFlowsCommand({
      projectPath: dir,
      config: undefined,
      args,
      log: (line) => (out += `${line}\n`),
      error: (line) => (out += `${line}\n`),
    });
    return { code, out };
  }

  it("no subcommand or an unknown one: usage and exit 1", async () => {
    expect(await run([])).toMatchObject({ code: 1 });
    const unknown = await run(["frobnicate"]);
    expect(unknown.code).toBe(1);
    expect(unknown.out).toContain("Unknown flows command: frobnicate");
    expect(unknown.out).toContain("upgrade <flow>");
  });

  it("upgrade: needs a flow, and --map takes old:new", async () => {
    expect((await run(["upgrade"])).out).toContain("name the flow to upgrade");
    expect((await run(["upgrade", "pin", "--map", "nocolon"])).out).toContain(
      '--map takes old:new, got "nocolon"',
    );
    expect((await run(["upgrade", "pin", "--from"])).out).toContain("--from needs a value");
  });

  it("upgrade in an app without flows: says so", async () => {
    const result = await run(["upgrade", "pin"]);
    expect(result.code).toBe(1);
    expect(result.out).toContain("this app has no flows");
  });
});

// A flow whose steps record which version ran them. `b` is page-facing.
function pinFlow(tag: string, options: { states?: string; extra?: string } = {}): string {
  const states =
    options.states ??
    `
    a: { on: { go: { handle: ({ to }) => to("b", { by: TAG }) } } },
    b: { on: { again: { from: "page", handle: ({ to }) => to("b", { by: TAG }) } } },`;
  return (
    `import { flow } from "@fast/core/flow";\n` +
    `const TAG = ${JSON.stringify(tag)};\n` +
    `export const pin = flow("pin", {\n` +
    `  per: ({ id }: { id: string }) => id,\n` +
    `  initial: "a",\n` +
    `  ${options.extra ?? ""}\n` +
    `  states: {${states}\n  },\n` +
    `});\n`
  );
}

const PIN_ROUTES = {
  "routes/api/begin.ts":
    `import { pin } from "../../flows/pin.flow";\n` +
    `export async function GET({ query }: { query: Record<string, string> }) {\n` +
    `  const run = await pin.start({ id: query.id });\n` +
    `  return { id: run.id, version: run.version };\n` +
    `}\n`,
  "routes/api/step.ts":
    `import { pin } from "../../flows/pin.flow";\n` +
    `export async function GET({ query }: { query: Record<string, string> }) {\n` +
    `  const result = await pin.send({ id: query.id }, query.event);\n` +
    `  const run = await pin.get({ id: query.id });\n` +
    `  return { result, run };\n` +
    `}\n`,
};

interface StepAnswer {
  result: { applied: boolean; state: string };
  run: { state: string; version: string; data: { by?: string } };
}

async function begin(server: Server, id: string): Promise<{ id: string; version: string }> {
  return (await (await fetch(`${server.origin}/api/begin?id=${id}`)).json()) as {
    id: string;
    version: string;
  };
}

async function step(server: Server, runId: string, event: string): Promise<StepAnswer> {
  return (await (
    await fetch(`${server.origin}/api/step?id=${runId}&event=${event}`)
  ).json()) as StepAnswer;
}

function cli(args: string[]): { code: number; out: string } {
  const result = Bun.spawnSync(["bun", CLI, ...args], { cwd: dir });
  return {
    code: result.exitCode,
    out: new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr),
  };
}

function manifestVersion(): string {
  const manifest = JSON.parse(
    readFileSync(join(dir, ".fast", "dist", "flows", "manifest.json"), "utf8"),
  ) as {
    file: string;
    version: string;
  }[];
  return manifest[0]?.version ?? "";
}

describe("fast build and fast start: runs are pinned to their version", () => {
  it("an old run keeps the old handler after a rebuild; a new run uses the new one; upgrade moves the old one", async () => {
    writeApp({ ...PIN_ROUTES, "flows/pin.flow.ts": pinFlow("v1") });
    expect(cli(["build"]).code).toBe(0);
    const v1 = manifestVersion();
    expect(v1).toMatch(/^[0-9a-f]{16}$/);

    const first = await serve("start");
    expect(first.output()).toContain("runs pinned to their version");
    const old = await begin(first, "old");
    expect(old.version).toBe(v1);
    await first.stop();

    write("flows/pin.flow.ts", pinFlow("v2"));
    expect(cli(["build"]).code).toBe(0);
    const v2 = manifestVersion();
    expect(v2).not.toBe(v1);

    const second = await serve("start");
    const oldStep = await step(second, old.id, "go");
    expect(oldStep.run).toMatchObject({ state: "b", version: v1, data: { by: "v1" } });
    const fresh = await begin(second, "new");
    expect(fresh.version).toBe(v2);
    expect((await step(second, fresh.id, "go")).run.data.by).toBe("v2");
    await second.stop();

    const upgraded = cli(["flows", "upgrade", "pin", "--from", v1]);
    expect(upgraded.code).toBe(0);
    expect(upgraded.out).toContain(`moved ${old.id}`);
    expect(upgraded.out).toContain("1 run(s) moved");

    const third = await serve("start");
    const after = await step(third, old.id, "again");
    expect(after.run).toMatchObject({ version: v2, data: { by: "v2" } });
    await third.stop();
  }, 60_000);

  it("flow files fast build did not bundle are bundled at fast start", async () => {
    writeApp({ ...PIN_ROUTES, "flows/pin.flow.ts": pinFlow("v1") });
    expect(cli(["build"]).code).toBe(0);
    rmSync(join(dir, ".fast", "dist", "flows"), { recursive: true });
    const server = await serve("start");
    const run = await begin(server, "x");
    expect(run.version).toMatch(/^[0-9a-f]{16}$/);
    await server.stop();
  }, 30_000);

  it("refuses to start when a page-facing state with live runs is gone; migrate lets it start", async () => {
    writeApp({ ...PIN_ROUTES, "flows/pin.flow.ts": pinFlow("v1") });
    expect(cli(["build"]).code).toBe(0);
    const first = await serve("start");
    const run = await begin(first, "p");
    await step(first, run.id, "go");
    await first.stop();

    const withoutB = `
    a: { on: { go: { handle: ({ to }) => to("c", { by: TAG }) } } },
    c: { on: { again: "c" } },`;
    write("flows/pin.flow.ts", pinFlow("v2", { states: withoutB }));
    expect(cli(["build"]).code).toBe(0);
    const refused = cli(["start", "--port", "0"]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain('flow "pin": state "b" is gone');
    expect(refused.out).toContain("1 live run");
    expect(refused.out).toContain("--map b:<state>");

    write("flows/pin.flow.ts", pinFlow("v3", { states: withoutB, extra: 'migrate: { b: "c" },' }));
    expect(cli(["build"]).code).toBe(0);
    const second = await serve("start");
    expect(second.output()).toContain('moved to "c" by migrate');
    const moved = await step(second, run.id, "again");
    expect(moved.run.state).toBe("c");
    await second.stop();
  }, 60_000);

  it("flows: { pin: false }: an old run uses the latest code, and build bundles nothing", async () => {
    writeApp({
      ...PIN_ROUTES,
      "fast.config.ts": "export default { flows: { pin: false } };\n",
      "flows/pin.flow.ts": pinFlow("v1"),
    });
    expect(cli(["build"]).code).toBe(0);
    expect(existsSync(join(dir, ".fast", "dist", "flows"))).toBe(false);
    const first = await serve("start");
    expect(first.output()).not.toContain("runs pinned");
    const old = await begin(first, "old");
    await first.stop();

    write("flows/pin.flow.ts", pinFlow("v2"));
    const second = await serve("start");
    expect((await step(second, old.id, "go")).run.data.by).toBe("v2");
    await second.stop();
  }, 60_000);
});

describe("fast dev: no pinning", () => {
  it("re-imports an edited flow file: the next event runs the new code", async () => {
    writeApp({ ...PIN_ROUTES, "flows/pin.flow.ts": pinFlow("v1") });
    const server = await serve("dev");
    const run = await begin(server, "d");
    expect((await step(server, run.id, "go")).run.data.by).toBe("v1");

    write("flows/pin.flow.ts", pinFlow("v2"));
    expect(await waitFor(() => server.output().includes("flows reloaded: pin"), 5000)).toBe(true);
    expect((await step(server, run.id, "again")).run.data.by).toBe("v2");
    await server.stop();
  }, 30_000);

  it("a removed occupied state: warns naming the runs and moves them to initial", async () => {
    writeApp({ ...PIN_ROUTES, "flows/pin.flow.ts": pinFlow("v1") });
    const server = await serve("dev");
    const run = await begin(server, "d");
    await step(server, run.id, "go");

    const withoutB = `
    a: { on: { go: { handle: ({ to }) => to("c", { by: TAG }) } } },
    c: {},`;
    write("flows/pin.flow.ts", pinFlow("v2", { states: withoutB }));
    expect(await waitFor(() => server.output().includes(run.id), 5000)).toBe(true);
    expect(server.output()).toContain('state "b" is gone; moved 1 run to "a"');
    const after = await step(server, run.id, "go");
    expect(after.result).toMatchObject({ applied: true, state: "c" });
    await server.stop();
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Task 4 review: a manifest older than the flow files is not used
// ---------------------------------------------------------------------------

describe("readFlowBundles(): stale builds", () => {
  const outDir = (): string => join(dir, ".fast", "dist");

  async function build(): Promise<void> {
    await writeFlowBundles(dir, outDir());
    // A later edit must land on a later mtime than the manifest.
    await Bun.sleep(20);
  }

  it("a fresh build: the bundles it wrote", async () => {
    write("flows/a.flow.ts", "export const a = 1;\n");
    await build();
    const bundles = readFlowBundles(dir, findFlowFiles(dir));
    expect(bundles?.map((bundle) => bundle.file)).toEqual([join(dir, "flows/a.flow.ts")]);
  });

  it("no build: null", () => {
    write("flows/a.flow.ts", "export const a = 1;\n");
    expect(readFlowBundles(dir, findFlowFiles(dir))).toBeNull();
  });

  it("a flow file added or removed since the build: null", async () => {
    write("flows/a.flow.ts", "export const a = 1;\n");
    await build();
    write("flows/b.flow.ts", "export const b = 1;\n");
    expect(readFlowBundles(dir, findFlowFiles(dir))).toBeNull();
    rmSync(join(dir, "flows/b.flow.ts"));
    rmSync(join(dir, "flows/a.flow.ts"));
    expect(readFlowBundles(dir, [])).toBeNull();
  });

  it("a flow file or a helper under flows/ edited after the build: null", async () => {
    write("flows/a.flow.ts", "export const a = 1;\n");
    write("flows/lib/helper.ts", "export const h = 1;\n");
    await build();
    write("flows/lib/helper.ts", "export const h = 2;\n");
    expect(readFlowBundles(dir, findFlowFiles(dir))).toBeNull();
    await build();
    expect(readFlowBundles(dir, findFlowFiles(dir))).not.toBeNull();
    write("flows/a.flow.ts", "export const a = 2;\n");
    expect(readFlowBundles(dir, findFlowFiles(dir))).toBeNull();
  });

  it("a bundle file missing from the build: null", async () => {
    write("flows/a.flow.ts", "export const a = 1;\n");
    await build();
    const manifest = JSON.parse(readFileSync(join(outDir(), "flows", "manifest.json"), "utf8")) as {
      version: string;
    }[];
    rmSync(join(outDir(), "flows", `${manifest[0]?.version}.js`));
    expect(readFlowBundles(dir, findFlowFiles(dir))).toBeNull();
  });
});

describe("fast start: stored code that fails to load", () => {
  it("refuses with a clear message instead of crashing", async () => {
    writeApp({ ...PIN_ROUTES, "flows/pin.flow.ts": pinFlow("v1") });
    expect(cli(["build"]).code).toBe(0);
    const first = await serve("start");
    const run = await begin(first, "p");
    await step(first, run.id, "go");
    await first.stop();

    const { Database } = await import("bun:sqlite");
    const db = new Database(join(dir, ".fast", "flows.db"));
    db.query("UPDATE fast_flow_versions SET code = ?").run('throw new Error("boom");');
    db.close();
    const withoutB = `
    a: { on: { go: { handle: ({ to }) => to("c", { by: TAG }) } } },
    c: {},`;
    write("flows/pin.flow.ts", pinFlow("v2", { states: withoutB }));
    expect(cli(["build"]).code).toBe(0);
    const refused = cli(["start", "--port", "0"]);
    expect(refused.code).toBe(1);
    // Edited in the database, the code no longer hashes to its version, so it is never run.
    expect(refused.out).toContain("could not load its stored code: stored code for flow version");
    expect(refused.out).not.toContain("boom");
    expect(refused.out).not.toContain("    at ");
  }, 60_000);
});
