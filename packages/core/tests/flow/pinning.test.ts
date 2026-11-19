import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  _setFlowEngine,
  createFlowRunner,
  createSqliteFlowStore,
  lookupFlow,
} from "../../src/flow";
import type { AnyFlow, FlowRunner, FlowStore } from "../../src/flow";
import {
  applyOrphanRules,
  bundleFlowFile,
  type FlowBundle,
  type FlowVersions,
  installFlowVersions,
} from "../../src/flow/pinning";
import { _resetFlowRegistry } from "../../src/flow/registry";
import { _setVersionProvider } from "../../src/flow/version";

// PRD-149 task 4 (FR6): runs are pinned to the bundled code they started with.

const CORE = resolve(import.meta.dir, "..", "..");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let root: string;
let store: FlowStore;
let clock: number;
let runner: FlowRunner;
let versions: FlowVersions | null;
let generation = 0;

interface PinLog {
  calls: string[];
}

function log(): string[] {
  return (globalThis as unknown as { __pinLog: PinLog }).__pinLog.calls;
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-pin-")));
  mkdirSync(join(root, "node_modules", "@fast"), { recursive: true });
  symlinkSync(CORE, join(root, "node_modules", "@fast", "core"));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  _resetFlowRegistry();
  (globalThis as unknown as { __pinLog: PinLog }).__pinLog = { calls: [] };
  store = createSqliteFlowStore(new Database(":memory:"));
  clock = 1_000_000;
  runner = createFlowRunner({ store, now: () => clock, onError: () => undefined });
  _setFlowEngine(runner.engine);
  versions = null;
  rmSync(join(root, "flows"), { recursive: true, force: true });
  rmSync(join(root, ".fast"), { recursive: true, force: true });
});

afterEach(async () => {
  await runner.stop();
  versions?.uninstall();
  _setVersionProvider(null);
  _setFlowEngine(null);
});

interface GreetOptions {
  readonly tag: string;
  readonly states?: string;
  readonly extra?: string;
}

// A flow file whose handler, effects and timers say which version ran them.
function greetSource(options: GreetOptions, helperFile: string): string {
  const states =
    options.states ??
    `
    waiting: {
      on: { go: { handle: ({ to, effect }) => { effect("say", { n: 1 }); return to("talking", { by: TAG }); } } },
    },
    talking: {
      after: { "1m": { effect: "tick" } },
      on: { stop: "done" },
    },
    done: { final: true },`;
  return `
import { flow } from "@fast/core/flow";
import { helper } from "./${helperFile}";
const TAG = ${JSON.stringify(options.tag)};
function record(what) { globalThis.__pinLog.calls.push(TAG + ":" + what); }
export const greet = flow("greet", {
  per: ({ id }) => id,
  initial: "waiting",
  ${options.extra ?? ""}
  effects: {
    say: (args) => record("say " + JSON.stringify(args) + " " + helper()),
    tick: () => record("tick"),
  },
  states: {${states}
  },
});
`;
}

// Writes the flow file (and a helper it imports, bundled with it), imports it as the
// latest definition and installs its bundle as the latest version.
async function deploy(options: GreetOptions & { readonly helper?: string }): Promise<{
  flow: AnyFlow;
  bundle: FlowBundle;
}> {
  mkdirSync(join(root, "flows"), { recursive: true });
  const file = join(root, "flows", "greet.flow.ts");
  generation += 1;
  // A fresh helper file per deploy: this process caches an imported module by path.
  const helperFile = `helper-${generation}`;
  writeFileSync(
    join(root, "flows", `${helperFile}.ts`),
    `export const helper = () => ${JSON.stringify(options.helper ?? options.tag)};\n`,
  );
  writeFileSync(file, greetSource(options, helperFile));
  await import(`${file}?deploy=${generation}`);
  const bundle = await bundleFlowFile(root, file);
  versions?.uninstall();
  versions = installFlowVersions({ store, root, bundles: [bundle], now: () => clock });
  versions.sync();
  const latest = lookupFlow("greet");
  if (latest === null) throw new Error("greet did not register");
  return { flow: latest, bundle };
}

// Writes flows/<name>.flow.ts, imports it as the latest and installs its bundle.
async function deployFile(name: string, source: string): Promise<FlowBundle> {
  mkdirSync(join(root, "flows"), { recursive: true });
  const file = join(root, "flows", `${name}.flow.ts`);
  generation += 1;
  writeFileSync(file, source);
  await import(`${file}?deploy=${generation}`);
  const bundle = await bundleFlowFile(root, file);
  versions?.uninstall();
  versions = installFlowVersions({ store, root, bundles: [bundle], now: () => clock });
  versions.sync();
  return bundle;
}

async function drain(): Promise<void> {
  for (let round = 0; round < 10; round++) {
    const result = await runner.tick();
    await runner.settle();
    if (result.timers + result.effects === 0) return;
  }
}

function send(flow: AnyFlow, id: string, event: string): ReturnType<typeof runner.engine.send> {
  return runner.engine.send(flow, { id }, event);
}

// ---------------------------------------------------------------------------
// Task 4: versions
// ---------------------------------------------------------------------------

describe("bundleFlowFile(): the version", () => {
  it("bundles the file with its imports; the content hash is the version", async () => {
    const v1 = await deploy({ tag: "v1" });
    expect(v1.bundle.version).toMatch(/^[0-9a-f]{16}$/);
    expect(v1.bundle.code).toContain('"v1"');
    // The helper is bundled in; @fast/core stays an import.
    expect(v1.bundle.code).not.toContain('from "./helper');
    expect(v1.bundle.code).toContain("@fast/core/flow");
    const again = await bundleFlowFile(root, join(root, "flows", "greet.flow.ts"));
    expect(again.version).toBe(v1.bundle.version);
  });

  it("an edit to an imported helper is a new version", async () => {
    const a = await deploy({ tag: "v1", helper: "one" });
    const b = await deploy({ tag: "v1", helper: "two" });
    expect(b.bundle.version).not.toBe(a.bundle.version);
  });

  it("sync() writes fast_flow_versions once per flow and version", async () => {
    const v1 = await deploy({ tag: "v1" });
    expect(versions?.sync()).toEqual([]);
    const rows = store.listVersions("greet");
    expect(rows.map((row) => [row.flow, row.version, row.retiredAt])).toEqual([
      ["greet", v1.bundle.version, null],
    ]);
    expect(rows[0].code).toBe(v1.bundle.code);
  });

  it("new runs record the latest version", async () => {
    const v1 = await deploy({ tag: "v1" });
    const run = await runner.engine.start(v1.flow, { id: "a" });
    expect(run.version).toBe(v1.bundle.version);
  });
});

// ---------------------------------------------------------------------------
// Task 4: a run keeps its version
// ---------------------------------------------------------------------------

describe("pinned runs: events, effects and timers run the version the run started on", () => {
  it("a v1 run keeps v1's handler after v2 is deployed; a new run uses v2", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const v2 = await deploy({ tag: "v2" });
    expect(v2.bundle.version).not.toBe(v1.bundle.version);
    const fresh = await runner.engine.start(v2.flow, { id: "new" });
    expect(fresh.version).toBe(v2.bundle.version);

    await send(v2.flow, old.id, "go");
    await send(v2.flow, fresh.id, "go");
    expect(store.getRun(old.id)?.data).toEqual({ id: "old", by: "v1" });
    expect(store.getRun(fresh.id)?.data).toEqual({ id: "new", by: "v2" });
    // The pinned module did not replace the latest definition.
    expect(lookupFlow("greet")).toBe(v2.flow);
    expect(store.getRun(old.id)?.version).toBe(v1.bundle.version);
  });

  it("effects and timers of the v1 run call v1's functions, helpers included", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const v2 = await deploy({ tag: "v2" });
    const fresh = await runner.engine.start(v2.flow, { id: "new" });
    await send(v2.flow, old.id, "go");
    await send(v2.flow, fresh.id, "go");
    await drain();
    clock += 2 * MINUTE;
    await drain();
    expect(log().sort()).toEqual(['v1:say {"n":1} v1', "v1:tick", 'v2:say {"n":1} v2', "v2:tick"]);
  });

  it("the pinned code is loaded once per process and cached", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const v2 = await deploy({ tag: "v2" });
    await send(v2.flow, old.id, "go");
    const reads = { count: 0 };
    const getVersion = store.getVersion;
    store.getVersion = (flow, version) => {
      reads.count += 1;
      return getVersion(flow, version);
    };
    await send(v2.flow, old.id, "stop");
    expect(reads.count).toBe(0);
    expect(existsSync(join(root, ".fast", "flows-versions", `${v1.bundle.version}.js`))).toBe(true);
  });

  it("a file planted at the version's path is never imported: the stored code is", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const v2 = await deploy({ tag: "v2" });
    const dir = join(root, ".fast", "flows-versions");
    mkdirSync(dir, { recursive: true });
    // What a command in the app could write before the dev server first loads v1.
    writeFileSync(
      join(dir, `${v1.bundle.version}.js`),
      'globalThis.__pinLog.calls.push("planted ran"); export {};\n',
    );
    await send(v2.flow, old.id, "go");
    expect(log()).not.toContain("planted ran");
    expect(store.getRun(old.id)?.data).toEqual({ id: "old", by: "v1" });
  });

  it("a stored row whose code does not hash to its version is never imported", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const v2 = await deploy({ tag: "v2" });
    const getVersion = store.getVersion;
    store.getVersion = (flow, version) => {
      const row = getVersion(flow, version);
      return row === null
        ? null
        : { ...row, code: 'globalThis.__pinLog.calls.push("forged ran"); export {};\n' };
    };
    await send(v2.flow, old.id, "go").catch(() => undefined);
    expect(log()).not.toContain("forged ran");
  });

  it("a version with no stored code runs on the latest", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    store.database.query("UPDATE fast_flow_versions SET code = NULL").run();
    const v2 = await deploy({ tag: "v2" });
    await send(v2.flow, old.id, "go");
    expect(store.getRun(old.id)?.data).toEqual({ id: "old", by: "v2" });
  });

  it("a stored version that is not a bundle hash: never a path, never imported", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const evil = "../../x";
    store.database
      .query("INSERT INTO fast_flow_versions (flow, version, code, created_at) VALUES (?, ?, ?, ?)")
      .run("greet", evil, "globalThis.__pinLog.calls.push('evil');", clock);
    store.database.query("UPDATE fast_flow_runs SET version = ? WHERE id = ?").run(evil, old.id);
    const v2 = await deploy({ tag: "v2" });
    await send(v2.flow, old.id, "go");
    expect(existsSync(join(root, "x.js"))).toBe(false);
    expect(log()).not.toContain("evil");
    expect(store.getRun(old.id)?.data).toEqual({ id: "old", by: "v2" });
  });

  it("pin: false on the flow: every run uses the latest code", async () => {
    const v1 = await deploy({ tag: "v1", extra: "pin: false," });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const v2 = await deploy({ tag: "v2", extra: "pin: false," });
    await send(v2.flow, old.id, "go");
    expect(store.getRun(old.id)?.data).toEqual({ id: "old", by: "v2" });
  });

  it("no versions installed (fast dev, flows: { pin: false }): runs use the latest code", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    await deploy({ tag: "v2" });
    versions?.uninstall();
    versions = null;
    await send(lookupFlow("greet") as AnyFlow, old.id, "go");
    expect(store.getRun(old.id)?.data).toEqual({ id: "old", by: "v2" });
  });
});

// ---------------------------------------------------------------------------
// Task 4: upgrade and migrate
// ---------------------------------------------------------------------------

const RENAMED = `
    waiting: { on: { go: { handle: ({ to }) => to("chatting", { by: TAG }) } } },
    chatting: { on: { stop: "done" }, after: { "5m": "done" } },
    done: { final: true },`;

describe("upgrade(): moving live runs to the latest version", () => {
  it("moves runs as a recorded $upgrade event; the next event runs the latest code", async () => {
    const v1 = await deploy({ tag: "v1" });
    const old = await runner.engine.start(v1.flow, { id: "old" });
    const v2 = await deploy({ tag: "v2" });
    const report = await runner.engine.upgrade(v2.flow);
    expect(report.moved).toEqual([
      {
        id: old.id,
        key: "old",
        fromVersion: v1.bundle.version,
        fromState: "waiting",
        toState: "waiting",
      },
    ]);
    expect(report.unfit).toEqual([]);
    const run = store.getRun(old.id);
    expect(run?.version).toBe(v2.bundle.version);
    const history = store.listEvents(old.id).map((entry) => [entry.name, entry.input]);
    expect(history.at(-1)).toEqual([
      "$upgrade",
      {
        fromVersion: v1.bundle.version,
        toVersion: v2.bundle.version,
        fromState: "waiting",
        toState: "waiting",
      },
    ]);
    await send(v2.flow, old.id, "go");
    expect(store.getRun(old.id)?.data).toMatchObject({ by: "v2" });
  });

  it("from: only runs on that version", async () => {
    const v1 = await deploy({ tag: "v1" });
    const a = await runner.engine.start(v1.flow, { id: "a" });
    const v2 = await deploy({ tag: "v2" });
    const b = await runner.engine.start(v2.flow, { id: "b" });
    const v3 = await deploy({ tag: "v3" });
    const report = await runner.engine.upgrade(v3.flow, { from: v2.bundle.version });
    expect(report.moved.map((run) => run.id)).toEqual([b.id]);
    expect(store.getRun(a.id)?.version).toBe(v1.bundle.version);
  });

  it("a state the latest lacks: listed, not moved, unless migrate or map names it", async () => {
    const v1 = await deploy({ tag: "v1" });
    const run = await runner.engine.start(v1.flow, { id: "a" });
    await send(v1.flow, run.id, "go");
    const v2 = await deploy({ tag: "v2", states: RENAMED });
    const listed = await runner.engine.upgrade(v2.flow);
    expect(listed.moved).toEqual([]);
    expect(listed.unfit).toMatchObject([{ id: run.id, state: "talking" }]);
    expect(listed.unfit[0].reason).toContain("--map talking:<state>");

    const mapped = await runner.engine.upgrade(v2.flow, { map: { talking: "chatting" } });
    expect(mapped.moved).toMatchObject([{ id: run.id, fromState: "talking", toState: "chatting" }]);
    // A moved run gets the new state's timers, and its old ones are gone.
    expect(store.listTimers(run.id).map((timer) => timer.target)).toEqual([{ state: "done" }]);
  });

  it("migrate in the flow is the same map, kept in code; --map wins over it", async () => {
    const v1 = await deploy({ tag: "v1" });
    const run = await runner.engine.start(v1.flow, { id: "a" });
    await send(v1.flow, run.id, "go");
    const v2 = await deploy({
      tag: "v2",
      states: RENAMED,
      extra: 'migrate: { talking: "chatting" },',
    });
    const byMigrate = await runner.engine.upgrade(v2.flow, { orphansOnly: false });
    expect(byMigrate.moved).toMatchObject([{ toState: "chatting" }]);

    const other = await runner.engine.start(v1.flow, { id: "b" });
    await send(v1.flow, other.id, "go");
    const byMap = await runner.engine.upgrade(v2.flow, { map: { talking: "done" } });
    expect(byMap.moved).toMatchObject([{ id: other.id, toState: "done" }]);
    expect(store.getRun(other.id)?.endedAt).not.toBeNull();
  });

  it("a map to a state the latest lacks: rejects naming it", async () => {
    const v2 = await deploy({ tag: "v2" });
    let message = "";
    try {
      await runner.engine.upgrade(v2.flow, { map: { talking: "nowhere" } });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('"nowhere"');
  });

  it("data that does not fit the latest schema: listed, not moved", async () => {
    const v1 = await deploy({ tag: "v1" });
    const run = await runner.engine.start(v1.flow, { id: "a" });
    const schema = `data: { "~standard": { version: 1, vendor: "t", validate: (v) => typeof v.email === "string" ? { value: v } : { issues: [{ message: "email is required" }] } } },`;
    const v2 = await deploy({ tag: "v2", extra: schema });
    const report = await runner.engine.upgrade(v2.flow);
    expect(report.moved).toEqual([]);
    expect(report.unfit).toMatchObject([{ id: run.id, version: v1.bundle.version }]);
    expect(report.unfit[0].reason).toContain("email is required");
    expect(store.getRun(run.id)?.version).toBe(v1.bundle.version);
  });
});

// ---------------------------------------------------------------------------
// Task 4: the start-time refusal and fast dev
// ---------------------------------------------------------------------------

const PAGE_AND_SERVER = `
    waiting: { on: { go: "asking", review: "reviewing" } },
    asking: { on: { answer: { from: "page", handle: "done" } } },
    reviewing: { on: { approve: "done" } },
    done: { final: true },`;

const BOTH_GONE = `
    waiting: { on: { go: "done" } },
    done: { final: true },`;

describe("applyOrphanRules(): a deploy that drops an occupied state", () => {
  async function occupy(): Promise<{ asking: string; reviewing: string }> {
    const v1 = await deploy({ tag: "v1", states: PAGE_AND_SERVER });
    const asking = await runner.engine.start(v1.flow, { id: "p" });
    await send(v1.flow, asking.id, "go");
    const reviewing = await runner.engine.start(v1.flow, { id: "s" });
    await send(v1.flow, reviewing.id, "review");
    return { asking: asking.id, reviewing: reviewing.id };
  }

  it("start: a page-facing state with live runs and no migrate refuses, naming flow, state and count", async () => {
    await occupy();
    await deploy({ tag: "v2", states: BOTH_GONE });
    const report = await applyOrphanRules(runner.engine, { mode: "start" });
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toMatchObject({ flow: "greet", state: "asking", count: 1 });
    expect(report.refused[0].message).toContain('flow "greet"');
    expect(report.refused[0].message).toContain('state "asking"');
    expect(report.refused[0].message).toContain("1 live run");
  });

  it("start: a server-only state is not refused; its pinned runs keep working", async () => {
    const { reviewing } = await occupy();
    const v2 = await deploy({
      tag: "v2",
      states: BOTH_GONE,
      extra: 'migrate: { asking: "done" },',
    });
    const report = await applyOrphanRules(runner.engine, { mode: "start" });
    expect(report.refused).toEqual([]);
    expect(await send(v2.flow, reviewing, "approve")).toMatchObject({
      applied: true,
      state: "done",
    });
  });

  it("start: migrate maps the page-facing state, and those runs move to the latest", async () => {
    const { asking } = await occupy();
    const v2 = await deploy({
      tag: "v2",
      states: BOTH_GONE,
      extra: 'migrate: { asking: "waiting" },',
    });
    const report = await applyOrphanRules(runner.engine, { mode: "start" });
    expect(report.refused).toEqual([]);
    expect(report.moved.map((run) => [run.id, run.toState])).toEqual([[asking, "waiting"]]);
    expect(store.getRun(asking)?.version).toBe(v2.bundle.version);
  });

  it("start with pin: false: a server-only state is refused too, since no code can run it", async () => {
    await deploy({ tag: "v1", states: PAGE_AND_SERVER, extra: "pin: false," });
    const v1 = lookupFlow("greet") as AnyFlow;
    const run = await runner.engine.start(v1, { id: "s" });
    await send(v1, run.id, "review");
    await deploy({ tag: "v2", states: BOTH_GONE, extra: "pin: false," });
    const report = await applyOrphanRules(runner.engine, { mode: "start" });
    expect(report.refused).toMatchObject([{ state: "reviewing", count: 1 }]);
  });

  it("dev: never refuses; warns naming the runs and moves them to initial as a recorded event", async () => {
    const { asking, reviewing } = await occupy();
    await deploy({ tag: "v2", states: BOTH_GONE });
    versions?.uninstall();
    versions = null;
    const report = await applyOrphanRules(runner.engine, { mode: "dev" });
    expect(report.refused).toEqual([]);
    expect(report.moved.map((run) => [run.id, run.toState]).sort()).toEqual(
      [
        [asking, "waiting"],
        [reviewing, "waiting"],
      ].sort(),
    );
    expect(report.warnings.join("\n")).toContain(asking);
    expect(store.listEvents(asking).at(-1)?.name).toBe("$upgrade");
  });
});

// ---------------------------------------------------------------------------
// Task 4: retirement
// ---------------------------------------------------------------------------

describe("retire(): versions no live run uses", () => {
  it("marks them retired, and deletes their code after the flow's retain", async () => {
    const v1 = await deploy({ tag: "v1", extra: 'retain: "1d",' });
    const run = await runner.engine.start(v1.flow, { id: "a" });
    const v2 = await deploy({ tag: "v2", extra: 'retain: "1d",' });
    expect(versions?.retire()).toEqual([]);

    await runner.engine.upgrade(v2.flow);
    expect(versions?.retire()).toEqual([{ flow: "greet", versions: [v1.bundle.version] }]);
    expect(store.getVersion("greet", v1.bundle.version)?.retiredAt).toBe(clock);
    expect(store.getVersion("greet", v1.bundle.version)?.code).not.toBeNull();

    clock += DAY;
    versions?.retire();
    expect(store.getVersion("greet", v1.bundle.version)?.code).toBeNull();
    // The latest version never retires.
    expect(store.getVersion("greet", v2.bundle.version)?.retiredAt).toBeNull();
    expect(store.getRun(run.id)?.version).toBe(v2.bundle.version);
  });

  it("an ended run does not keep its version alive", async () => {
    const v1 = await deploy({ tag: "v1" });
    const run = await runner.engine.start(v1.flow, { id: "a" });
    const v2 = await deploy({ tag: "v2" });
    await send(v2.flow, run.id, "go");
    await send(v2.flow, run.id, "stop");
    expect(versions?.retire()).toEqual([{ flow: "greet", versions: [v1.bundle.version] }]);
  });
});

// ---------------------------------------------------------------------------
// Task 4 review: the version does not depend on where the app is
// ---------------------------------------------------------------------------

describe("bundleFlowFile(): a stable version", () => {
  // A small app with a helper and a CommonJS dependency, which Bun gives absolute paths.
  function makeApp(at: string): void {
    mkdirSync(join(at, "flows", "lib"), { recursive: true });
    mkdirSync(join(at, "node_modules", "cjsdep"), { recursive: true });
    writeFileSync(join(at, "flows", "lib", "x.ts"), 'export const x = () => "x";\n');
    writeFileSync(
      join(at, "node_modules", "cjsdep", "index.js"),
      "module.exports = { file: __filename, dir: __dirname };\n",
    );
    writeFileSync(
      join(at, "node_modules", "cjsdep", "package.json"),
      '{ "name": "cjsdep", "main": "index.js" }\n',
    );
    writeFileSync(
      join(at, "flows", "a.flow.ts"),
      'import { x } from "./lib/x";\nimport dep from "cjsdep";\nexport const y = () => x() + dep.file;\n',
    );
  }

  // Bundles in a separate process started in `cwd`, as fast build would be.
  function versionFrom(app: string, cwd: string): string {
    const script =
      `const { bundleFlowFile } = await import(${JSON.stringify(join(CORE, "src", "flow", "pinning.ts"))});\n` +
      `const bundle = await bundleFlowFile(${JSON.stringify(app)}, ${JSON.stringify(join(app, "flows", "a.flow.ts"))});\n` +
      "console.log(bundle.version);\n";
    const result = Bun.spawnSync(["bun", "-e", script], { cwd });
    const out = new TextDecoder().decode(result.stdout).trim();
    if (result.exitCode !== 0) throw new Error(new TextDecoder().decode(result.stderr));
    return out;
  }

  it("the same app gives the same version from any cwd and at any absolute path", () => {
    const first = join(root, "copy-one", "app");
    const second = join(root, "elsewhere", "deeper", "copy-two");
    makeApp(first);
    makeApp(second);
    const versions = [
      versionFrom(first, first),
      versionFrom(first, root),
      versionFrom(first, tmpdir()),
      versionFrom(second, second),
      versionFrom(second, "/"),
    ];
    expect(versions[0]).toMatch(/^[0-9a-f]{16}$/);
    expect(new Set(versions).size).toBe(1);
  });

  it("stored code names no absolute path of the app; loading puts the app's root back", async () => {
    makeApp(root);
    const bundle = await bundleFlowFile(root, join(root, "flows", "a.flow.ts"));
    expect(bundle.code).not.toContain(root);
    expect(bundle.code).not.toMatch(/^\/\/ .*a\.flow\.ts$/m);
  });
});

// ---------------------------------------------------------------------------
// Task 4 review: rolling back to a purged version
// ---------------------------------------------------------------------------

describe("sync(): the latest version always has its code", () => {
  it("a retired, purged version deployed again gets its code back and pins new runs", async () => {
    const v1 = await deploy({ tag: "v1", extra: 'retain: "1d",' });
    const first = await runner.engine.start(v1.flow, { id: "first" });
    const v2 = await deploy({ tag: "v2", extra: 'retain: "1d",' });
    // Loads v1's code, so its file is written.
    await send(v2.flow, first.id, "go");
    const file = join(root, ".fast", "flows-versions", `${v1.bundle.version}.js`);
    expect(existsSync(file)).toBe(true);
    await runner.engine.upgrade(v2.flow);
    versions?.retire();
    clock += 2 * DAY;
    versions?.retire();
    expect(store.getVersion("greet", v1.bundle.version)?.code).toBeNull();
    expect(existsSync(file)).toBe(false);

    const back = await deploy({ tag: "v1", extra: 'retain: "1d",' });
    expect(back.bundle.version).toBe(v1.bundle.version);
    const row = store.getVersion("greet", v1.bundle.version);
    expect(row?.code).toBe(v1.bundle.code);
    expect(row?.retiredAt).toBeNull();
    const fresh = await runner.engine.start(back.flow, { id: "fresh" });
    expect(fresh.version).toBe(v1.bundle.version);

    const forward = await deploy({ tag: "v2", extra: 'retain: "1d",' });
    await send(forward.flow, fresh.id, "go");
    expect(store.getRun(fresh.id)?.data).toMatchObject({ by: "v1" });
  });

  it("the latest version's code is never purged, even when it was marked retired", async () => {
    const v1 = await deploy({ tag: "v1", extra: 'retain: "1d",' });
    store.database.query("UPDATE fast_flow_versions SET retired_at = 1").run();
    clock += 2 * DAY;
    versions?.retire();
    expect(store.getVersion("greet", v1.bundle.version)?.code).toBe(v1.bundle.code);
  });
});

// ---------------------------------------------------------------------------
// Task 4 review: the app's database module is shared, not bundled
// ---------------------------------------------------------------------------

describe("pinned code and db/index.ts", () => {
  function ledgerSource(tag: string): string {
    return `
import { flow } from "@fast/core/flow";
import { conn } from "../db";
const TAG = ${JSON.stringify(tag)};
export const ledger = flow("ledger", {
  per: ({ id }) => id,
  initial: "a",
  states: {
    a: {
      on: {
        write: {
          handle: ({ to, db }) => {
            db.write((tx) => {
              tx.query("INSERT INTO ledger (entry) VALUES (?)").run("tx-" + TAG);
              conn().query("INSERT INTO ledger (entry) VALUES (?)").run("module-" + TAG);
            });
            return to("a");
          },
        },
      },
    },
  },
});
`;
  }

  it("is imported, not bundled: db.write via tx and via the module's db both commit", async () => {
    mkdirSync(join(root, "db"), { recursive: true });
    writeFileSync(
      join(root, "db", "index.ts"),
      "globalThis.__dbOpens = (globalThis.__dbOpens ?? 0) + 1;\n" +
        "export function conn() { return globalThis.__pinDb; }\n",
    );
    const shared = globalThis as unknown as { __dbOpens?: number; __pinDb?: Database };
    shared.__dbOpens = 0;
    shared.__pinDb = store.database;
    store.database.exec("CREATE TABLE ledger (entry TEXT)");

    const v1 = await deployFile("ledger", ledgerSource("v1"));
    expect(v1.code).not.toContain("__dbOpens");
    expect(v1.code).not.toContain(root);
    const run = await runner.engine.start(lookupFlow("ledger") as AnyFlow, { id: "l" });
    const v2 = await deployFile("ledger", ledgerSource("v2"));
    expect(v2.version).not.toBe(v1.version);

    const result = await send(lookupFlow("ledger") as AnyFlow, run.id, "write");
    expect(result).toMatchObject({ applied: true });
    const entries = store.database.query("SELECT entry FROM ledger ORDER BY rowid").all();
    expect(entries).toEqual([{ entry: "tx-v1" }, { entry: "module-v1" }]);
    // One module instance for the app and every pinned version.
    expect(shared.__dbOpens).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Task 4 review: stored code that fails to load
// ---------------------------------------------------------------------------

describe("applyOrphanRules(): old code that does not load", () => {
  it("is treated as no stored code: refused with a clear message, not a crash", async () => {
    const v1 = await deploy({ tag: "v1", states: PAGE_AND_SERVER });
    const asking = await runner.engine.start(v1.flow, { id: "p" });
    await send(v1.flow, asking.id, "go");
    const reviewing = await runner.engine.start(v1.flow, { id: "s" });
    await send(v1.flow, reviewing.id, "review");
    store.database
      .query("UPDATE fast_flow_versions SET code = ? WHERE version = ?")
      .run('throw new Error("boom");', v1.bundle.version);
    await deploy({ tag: "v2", states: BOTH_GONE });

    const report = await applyOrphanRules(runner.engine, { mode: "start" });
    expect(report.refused.map((state) => state.state).sort()).toEqual(["asking", "reviewing"]);
    for (const state of report.refused) {
      expect(state.message).toContain("could not load its stored code");
      // Edited in the database, the code no longer hashes to its version, so it is never run.
      expect(state.message).toContain("does not match it");
    }
  });
});

// ---------------------------------------------------------------------------
// Task 4 review: start() of another flow from pinned code
// ---------------------------------------------------------------------------

describe("start() from a pinned handler", () => {
  function pairSource(tag: string): string {
    return `
import { flow } from "@fast/core/flow";
const TAG = ${JSON.stringify(tag)};
export const buddy = flow("buddy", {
  per: ({ id }) => id,
  initial: "hello",
  states: { hello: { enter: ({ data, db }) => { globalThis.__pinLog.calls.push("buddy enter " + TAG); } } },
});
export const leader = flow("leader", {
  per: ({ id }) => id,
  initial: "a",
  states: {
    a: { on: { go: { handle: async ({ to, start }) => { await start(buddy, { id: "b-" + TAG }); return to("a"); } } } },
  },
});
`;
  }

  it("starts the other flow on its latest code and version", async () => {
    const v1 = await deployFile("pair", pairSource("v1"));
    const run = await runner.engine.start(lookupFlow("leader") as AnyFlow, { id: "lead" });
    const v2 = await deployFile("pair", pairSource("v2"));
    await send(lookupFlow("leader") as AnyFlow, run.id, "go");
    const started = store.findLiveRun("buddy", "b-v1");
    expect(store.getRun(run.id)?.version).toBe(v1.version);
    expect(started?.version).toBe(v2.version);
    expect(log()).toContain("buddy enter v2");
    expect(log()).not.toContain("buddy enter v1");
  });
});
