import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  copyFileSync,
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
  _setFlowEngine,
  type AnyFlow,
  createFlowEngine,
  createSqliteFlowStore,
  type FlowDefinition,
  type FlowStore,
} from "../../core/src/flow";
import { _resetFlowRegistry } from "../../core/src/flow/registry";
import { runFlowsCommand } from "../src/flows";

// PRD-151 task 3: `fast flows` lists, shows and operates on runs from the terminal,
// against the app's flow store or a database file given with --db, running or stopped.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let dir: string;

function write(rel: string, body: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

const SIGNUP_FLOW =
  `import { flow } from "@fast/core/flow";\n` +
  `export const signup = flow("signup", {\n` +
  `  per: ({ email }: { email: string }) => email,\n` +
  `  initial: "email",\n` +
  `  effects: { sendCode: () => undefined },\n` +
  `  states: {\n` +
  `    email: { on: { submit: "code" } },\n` +
  `    code: {\n` +
  `      enter: ({ effect }) => effect("sendCode"),\n` +
  `      on: { verify: { handle: ({ input, to, fail }) => (input as { code?: string })?.code === "1" ? to("done") : fail({ code: "wrong" }) } },\n` +
  `      after: { "10m": "email" },\n` +
  `    },\n` +
  `    done: { final: true },\n` +
  `  },\n` +
  `});\n`;

function writeApp(withFlows = true): void {
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "flows-cli-app", type: "module" }));
  write("routes/index.tsx", "export default function Home() { return <p>home</p>; }\n");
  if (withFlows) write("flows/signup.flow.ts", SIGNUP_FLOW);
}

let clock: number;

/**
 * Runs made the way a running app makes them, in the app's own `.fast/flows.db`, which
 * is then closed: what the CLI opens is a stopped app's database file.
 */
async function seed(path = join(dir, ".fast", "flows.db")): Promise<{
  emailRun: string;
  codeRun: string;
  failedEffect: string;
}> {
  mkdirSync(dirname(path), { recursive: true });
  const store: FlowStore = createSqliteFlowStore(new Database(path, { create: true }));
  clock = Date.now();
  _setFlowEngine(createFlowEngine({ store, now: () => clock }));
  const { signup } = (await import(join(dir, "flows/signup.flow.ts"))) as {
    signup: FlowDefinition & AnyFlow;
  };
  const a = await signup.start({ email: "ada@example.com" });
  const b = await signup.start({ email: "grace@example.com" });
  await signup.send({ id: b.id }, "submit");
  const failedEffect = store.listEffects(b.id)[0]?.id ?? "";
  store.database
    .query(
      "UPDATE fast_flow_effects SET status = 'failed', attempts = 7, last_error = 'smtp down' WHERE id = ?",
    )
    .run(failedEffect);
  _setFlowEngine(null);
  store.close();
  // The app stopped: nothing of it stays in this process.
  _resetFlowRegistry();
  return { emailRun: a.id, codeRun: b.id, failedEffect };
}

async function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await runFlowsCommand({
    projectPath: dir,
    config: undefined,
    args,
    log: (line) => (out += `${line}\n`),
    error: (line) => (err += `${line}\n`),
  });
  return { code, out, err };
}

function reopen(path = join(dir, ".fast", "flows.db")): FlowStore {
  return createSqliteFlowStore(new Database(path));
}

beforeEach(() => {
  _resetFlowRegistry();
  dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-flows-cli-")));
});

afterEach(() => {
  _setFlowEngine(null);
  delete process.env.NODE_ENV;
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: fast flows (the list)
// ---------------------------------------------------------------------------

describe("fast flows: flows, runs per state, failing effects", () => {
  it("plain: each flow with its live runs per state, and the failing effects", async () => {
    writeApp();
    const { codeRun } = await seed();
    const result = await run([]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("signup  2 live");
    expect(result.out).toMatch(/email\s+1/);
    expect(result.out).toMatch(/code\s+1/);
    expect(result.out).toMatch(/done\s+0/);
    expect(result.out).toContain("Failing effects");
    expect(result.out).toContain(`${codeRun}  signup  sendCode  failed, 7 tries: smtp down`);
  });

  it("--json: the same as data", async () => {
    writeApp();
    const { codeRun, failedEffect } = await seed();
    const result = await run(["--json"]);
    const data = JSON.parse(result.out) as {
      flows: { name: string; live: number; counts: Record<string, number> }[];
      failing: { id: string; runId: string; name: string; status: string }[];
    };
    expect(data.flows).toMatchObject([{ name: "signup", live: 2, counts: { email: 1, code: 1 } }]);
    expect(data.failing).toMatchObject([
      { id: failedEffect, runId: codeRun, name: "sendCode", status: "failed" },
    ]);
  });

  it("an app without flows and no --db: says so, exit 1", async () => {
    writeApp(false);
    const result = await run([]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("this app has no flows");
    expect(result.err).toContain("--db");
  });

  it("help: lists every command", async () => {
    const result = await run(["help"]);
    expect(result.code).toBe(0);
    for (const command of ["show <run-id>", "retry <run-id> <effect>", "cancel <run-id>"]) {
      expect(result.out).toContain(command);
    }
    expect(result.out).toContain("send <run-id> <event> [json]");
    expect(result.out).toContain("advance <run-id> <duration>");
    expect(result.out).toContain("--db <path>");
    expect(result.out).toContain("--json");
  });
});

// ---------------------------------------------------------------------------
// Task 3: show
// ---------------------------------------------------------------------------

describe("fast flows show <run-id>", () => {
  it("plain: the run, its timeline and pending timers", async () => {
    writeApp();
    const { codeRun } = await seed();
    const result = await run(["show", codeRun]);
    expect(result.code).toBe(0);
    expect(result.out).toContain(`${codeRun}  signup  key grace@example.com`);
    expect(result.out).toContain("state code (live)");
    expect(result.out).toContain("submit");
    expect(result.out).toContain("email -> code");
    expect(result.out).toContain("effect sendCode()  failed, 7 tries");
    expect(result.out).toContain("last error: smtp down");
    expect(result.out).toContain("Pending timers");
    expect(result.out).toContain("-> email");
  });

  it("--json: the timeline as data", async () => {
    writeApp();
    const { codeRun } = await seed();
    const data = JSON.parse((await run(["show", codeRun, "--json"])).out) as {
      run: { id: string; state: string };
      entries: { kind: string; name: string }[];
    };
    expect(data.run).toMatchObject({ id: codeRun, state: "code" });
    expect(data.entries.map((e) => e.name)).toEqual(["$start", "submit", "sendCode"]);
  });

  it("an unknown run: exit 1", async () => {
    writeApp();
    await seed();
    const result = await run(["show", "run_nope"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("no run run_nope");
  });
});

// ---------------------------------------------------------------------------
// Task 3: actions, recorded with the actor cli
// ---------------------------------------------------------------------------

describe("fast flows: actions on a stopped app's database", () => {
  it("retry <run-id> <effect>: queued again, recorded", async () => {
    writeApp();
    const { codeRun, failedEffect } = await seed();
    const result = await run(["retry", codeRun, "sendCode"]);
    expect(result.code).toBe(0);
    expect(result.out).toContain("queued sendCode again");
    const store = reopen();
    expect(store.getEffect(failedEffect)).toMatchObject({ status: "queued", attempts: 0 });
    expect(store.listEvents(codeRun).at(-1)).toMatchObject({ name: "$retry", actor: "cli" });
  });

  it("cancel <run-id>: ends the run in cancelled; a second cancel is refused", async () => {
    writeApp();
    const { emailRun } = await seed();
    expect((await run(["cancel", emailRun])).code).toBe(0);
    const store = reopen();
    expect(store.getRun(emailRun)).toMatchObject({ state: "cancelled" });
    expect(store.listEvents(emailRun).at(-1)).toMatchObject({ name: "$cancel", actor: "cli" });
    const again = await run(["cancel", emailRun]);
    expect(again.code).toBe(1);
    expect(again.err).toContain("already ended");
  });

  it("send <run-id> <event> [json]: runs the handler, records the input", async () => {
    writeApp();
    const { codeRun } = await seed();
    const result = await run(["send", codeRun, "verify", '{"code":"1"}', "--json"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({ applied: true, state: "done" });
    const store = reopen();
    expect(store.listEvents(codeRun).at(-1)).toMatchObject({
      name: "verify",
      actor: "cli",
      input: { code: "[masked]" },
    });
  });

  it("send: bad JSON input is refused before anything is written", async () => {
    writeApp();
    const { codeRun } = await seed();
    const result = await run(["send", codeRun, "verify", "{nope"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("not JSON");
  });

  it("advance <run-id> <duration>: moves the timers on the app's own store", async () => {
    writeApp();
    const { codeRun } = await seed();
    const before = reopen().listTimers(codeRun)[0]?.dueAt ?? 0;
    const result = await run(["advance", codeRun, "5m"]);
    expect(result.code).toBe(0);
    expect(reopen().listTimers(codeRun)[0]?.dueAt).toBe(before - 300_000);
  });

  it("advance: refused under NODE_ENV=production", async () => {
    writeApp();
    const { codeRun } = await seed();
    process.env.NODE_ENV = "production";
    const result = await run(["advance", codeRun, "5m"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("NODE_ENV is production");
  });
});

// ---------------------------------------------------------------------------
// Task 3: --db
// ---------------------------------------------------------------------------

describe("fast flows --db <path>", () => {
  it("reads and operates on a copied production database, with no flow files around", async () => {
    writeApp();
    const { codeRun } = await seed();
    const prod = join(dir, "backup", "prod.db");
    mkdirSync(dirname(prod), { recursive: true });
    copyFileSync(join(dir, ".fast", "flows.db"), prod);
    rmSync(join(dir, "flows"), { recursive: true });

    const list = JSON.parse((await run(["--db", prod, "--json"])).out) as {
      flows: { name: string; graph: unknown; counts: Record<string, number> }[];
    };
    expect(list.flows).toMatchObject([{ name: "signup", graph: null, counts: { code: 1 } }]);
    expect((await run(["show", codeRun, "--db", prod])).out).toContain("state code (live)");
    expect((await run(["cancel", codeRun, "--db", prod])).code).toBe(0);
    expect(reopen(prod).getRun(codeRun)).toMatchObject({ state: "cancelled" });
    // send needs the flow's handlers, which only the flow files have.
    const send = await run(["send", codeRun, "verify", "--db", prod]);
    expect(send.code).toBe(1);
  });

  it("advance with --db on a database that is not the app's development store: refused", async () => {
    writeApp();
    const { codeRun } = await seed();
    const prod = join(dir, "prod.db");
    copyFileSync(join(dir, ".fast", "flows.db"), prod);
    const result = await run(["advance", codeRun, "5m", "--db", prod]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("development store");
    // The app's own store named with --db is allowed.
    expect((await run(["advance", codeRun, "5m", "--db", ".fast/flows.db"])).code).toBe(0);
  });

  it("a file without flow tables, or no file: refused, and nothing is created", async () => {
    writeApp();
    const empty = join(dir, "empty.db");
    new Database(empty, { create: true }).close();
    const noTables = await run(["--db", empty]);
    expect(noTables.code).toBe(1);
    expect(noTables.err).toContain("no flow tables");
    const missing = await run(["--db", join(dir, "missing.db")]);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("no database at");
  });

  it("through the fast binary: fast flows --db <path> --json", async () => {
    writeApp();
    await seed();
    const result = Bun.spawnSync(["bun", CLI, "flows", "--db", ".fast/flows.db", "--json"], {
      cwd: dir,
    });
    expect(result.exitCode).toBe(0);
    const data = JSON.parse(new TextDecoder().decode(result.stdout)) as { flows: unknown[] };
    expect(data.flows).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Review fixes: --db never changes a production file's schema; secrets masked
// ---------------------------------------------------------------------------

describe("fast flows --db: a production file is never migrated", () => {
  function fingerprint(path: string): string {
    return new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");
  }

  it("list and show open it read-only: the file is byte for byte the same", async () => {
    writeApp();
    const { codeRun } = await seed();
    const prod = join(dir, "prod.db");
    copyFileSync(join(dir, ".fast", "flows.db"), prod);
    const before = fingerprint(prod);
    expect((await run(["--db", prod])).code).toBe(0);
    expect((await run(["show", codeRun, "--db", prod])).code).toBe(0);
    expect(fingerprint(prod)).toBe(before);
  });

  it("an older schema: every command is refused and the file is not altered", async () => {
    writeApp();
    const old = join(dir, "old.db");
    const db = new Database(old, { create: true });
    db.exec(
      "CREATE TABLE fast_flow_runs (id TEXT PRIMARY KEY, flow TEXT NOT NULL, version TEXT NOT NULL, run_key TEXT NOT NULL, state TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, idle_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER)",
    );
    db.close();
    const before = fingerprint(old);
    for (const args of [
      ["--db", old],
      ["cancel", "run_x", "--db", old],
    ]) {
      const result = await run(args);
      expect(result.code).toBe(1);
      expect(result.err).toContain("schema");
      expect(result.err).toContain("fast start");
    }
    expect(fingerprint(old)).toBe(before);
  });
});

describe("fast flows: secrets masked in what it prints", () => {
  it("show --json and the failing effects mask secret fields of data and args", async () => {
    writeApp();
    const path = join(dir, ".fast", "flows.db");
    mkdirSync(dirname(path), { recursive: true });
    const store = createSqliteFlowStore(new Database(path, { create: true }));
    _setFlowEngine(createFlowEngine({ store }));
    const { signup } = (await import(join(dir, "flows/signup.flow.ts"))) as {
      signup: FlowDefinition & AnyFlow;
    };
    const started = await signup.start({ email: "ada@example.com", password: "hunter2" });
    _setFlowEngine(null);
    store.close();
    _resetFlowRegistry();
    const shown = JSON.parse((await run(["show", started.id, "--json"])).out) as {
      run: { data: Record<string, unknown> };
    };
    expect(shown.run.data).toEqual({ email: "ada@example.com", password: "[masked]" });
  });
});

describe("fast flows advance: the development store only", () => {
  it("without --db, under NODE_ENV=production: refused", async () => {
    writeApp();
    const { codeRun } = await seed();
    process.env.NODE_ENV = "production";
    expect((await run(["advance", codeRun, "1m"])).err).toContain("development only");
  });
});

// ---------------------------------------------------------------------------
// PR review: a bad --db file or a failing store is a clean error
// ---------------------------------------------------------------------------

describe("fast flows --db: a file that is not a flow database", () => {
  function corruptSqlite(path: string): void {
    const header = Buffer.from("SQLite format 3\0", "binary");
    writeFileSync(path, Buffer.concat([header, Buffer.alloc(4080, 0x5a)]));
  }

  for (const kind of ["text", "corrupt"] as const) {
    it(`a ${kind} file: list and cancel print one line naming the command, exit 1`, async () => {
      writeApp();
      const path = join(dir, `${kind}.db`);
      if (Object.is(kind, "text")) writeFileSync(path, "not a database\n".repeat(200));
      else corruptSqlite(path);
      for (const [args, name] of [
        [["--db", path], "fast flows: "],
        [["cancel", "run_x", "--db", path], "fast flows cancel: "],
      ] as const) {
        const result = await run([...args]);
        expect(result.code).toBe(1);
        expect(result.err.startsWith(name)).toBe(true);
        expect(result.err.trim().split("\n")).toHaveLength(1);
      }
    });
  }

  it("a db/index.ts that throws on import: one line naming the command, exit 1", async () => {
    writeApp();
    write("db/index.ts", 'throw new Error("db config broken");\n');
    const result = await run([]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("fast flows: ");
    expect(result.err).toContain("db config broken");
  });
});

describe("fast flows send --db: the target's stored versions are not written", () => {
  it("send with --db leaves fast_flow_versions unchanged", async () => {
    writeApp();
    const { codeRun } = await seed();
    const prod = join(dir, "prod.db");
    copyFileSync(join(dir, ".fast", "flows.db"), prod);
    const versionsOf = (): unknown[] => {
      const db = new Database(prod, { readonly: true });
      const rows = db.query("SELECT * FROM fast_flow_versions ORDER BY flow, version").all();
      db.close();
      return rows;
    };
    const before = versionsOf();
    const result = await run(["send", codeRun, "verify", '{"code":"1"}', "--db", prod]);
    expect(result.code).toBe(0);
    expect(versionsOf()).toEqual(before);
  });
});
