import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDb } from "../../src/db";
import { createSqliteFlowStore, resolveFlowStore } from "../../src/flow";
import type { FlowStore, RunRecord } from "../../src/flow";

function tableNames(db: Database): string[] {
  return (
    db.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
      name: string;
    }[]
  ).map((row) => row.name);
}

function sampleRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "run_aaaaaaaaaaaaaaaaaaaaaa",
    flow: "login",
    version: "v1",
    key: "visitor-1",
    state: "identify",
    data: { attempts: 0 },
    rev: 1,
    idleAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    endedAt: null,
    erasedAt: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Task 1: the SQLite store and its tables
// ---------------------------------------------------------------------------

describe("createSqliteFlowStore(): tables", () => {
  it("creates the flow tables, and only those, on a fresh database", () => {
    const db = new Database(":memory:");
    createSqliteFlowStore(db);
    expect(tableNames(db)).toEqual([
      "fast_flow_effects",
      "fast_flow_events",
      "fast_flow_handoffs",
      "fast_flow_links",
      "fast_flow_runs",
      "fast_flow_timers",
      "fast_flow_versions",
    ]);
  });

  it("opening twice on one database is safe", () => {
    const db = new Database(":memory:");
    createSqliteFlowStore(db);
    expect(() => createSqliteFlowStore(db)).not.toThrow();
  });
});

describe("createSqliteFlowStore(): runs", () => {
  let store: FlowStore;
  beforeEach(() => {
    store = createSqliteFlowStore(new Database(":memory:"));
  });

  it("inserts and reads a run by id and by live key", () => {
    expect(store.insertRun(sampleRun())).toBe(true);
    expect(store.getRun("run_aaaaaaaaaaaaaaaaaaaaaa")).toEqual(sampleRun());
    expect(store.findLiveRun("login", "visitor-1")).toEqual(sampleRun());
    expect(store.findLiveRun("login", "visitor-2")).toBeNull();
    expect(store.findLiveRun("other", "visitor-1")).toBeNull();
  });

  it("one live run per flow and key: a second insert is refused", () => {
    store.insertRun(sampleRun());
    expect(store.insertRun(sampleRun({ id: "run_bbbbbbbbbbbbbbbbbbbbbb" }))).toBe(false);
  });

  it("an ended run does not block a new live run for the key", () => {
    store.insertRun(sampleRun({ state: "done", endedAt: 2000 }));
    expect(store.insertRun(sampleRun({ id: "run_bbbbbbbbbbbbbbbbbbbbbb" }))).toBe(true);
    expect(store.findLiveRun("login", "visitor-1")?.id).toBe("run_bbbbbbbbbbbbbbbbbbbbbb");
  });

  it("updateRun(): applies only at the expected rev", () => {
    store.insertRun(sampleRun());
    const next = sampleRun({ state: "otp", rev: 2, updatedAt: 1500 });
    expect(store.updateRun(next, 1)).toBe(true);
    expect(store.updateRun(sampleRun({ state: "done", rev: 2 }), 1)).toBe(false);
    expect(store.getRun(next.id)).toEqual(next);
  });

  it("listIdleRuns(): live runs whose idle time has passed", () => {
    store.insertRun(sampleRun({ idleAt: 5000 }));
    store.insertRun(sampleRun({ id: "run_bbbbbbbbbbbbbbbbbbbbbb", key: "k2", idleAt: 9000 }));
    store.insertRun(
      sampleRun({ id: "run_cccccccccccccccccccccc", key: "k3", idleAt: 1000, endedAt: 1 }),
    );
    expect(store.listIdleRuns(6000, 10, ["login"]).map((run) => run.id)).toEqual([
      "run_aaaaaaaaaaaaaaaaaaaaaa",
    ]);
  });

  it("transaction(): rolls everything back when the function throws", () => {
    expect(() =>
      store.transaction(() => {
        store.insertRun(sampleRun());
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.getRun("run_aaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 2: transactions are synchronous; the step reads the last event by name
// ---------------------------------------------------------------------------

describe("createSqliteFlowStore(): synchronous transactions", () => {
  let store: FlowStore;
  beforeEach(() => {
    store = createSqliteFlowStore(new Database(":memory:"));
  });

  it("transaction(): a function returning a Promise throws and rolls back", () => {
    const asyncWork = async (): Promise<void> => {
      store.insertRun(sampleRun());
    };
    // @ts-expect-error: bun:sqlite transactions cannot await, so the type refuses a Promise
    expect(() => store.transaction(asyncWork)).toThrow(/synchronous/);
    expect(store.getRun("run_aaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
  });

  it("transaction(): a nested function returning a Promise also throws", () => {
    expect(() =>
      store.transaction(() => {
        store.insertRun(sampleRun());
        // @ts-expect-error: a Promise-returning function is a compile error
        store.transaction(() => Promise.resolve(1));
      }),
    ).toThrow(/synchronous/);
    expect(store.getRun("run_aaaaaaaaaaaaaaaaaaaaaa")).toBeNull();
  });

  it("transaction(): returns the function's value", () => {
    const value: number = store.transaction(() => 42);
    expect(value).toBe(42);
  });

  it("lastEventAt(): the time of the run's latest event with that name", () => {
    store.insertRun(sampleRun());
    const base = {
      runId: "run_aaaaaaaaaaaaaaaaaaaaaa",
      input: null,
      result: null,
      actor: null,
      sender: "server" as const,
    };
    expect(store.lastEventAt("run_aaaaaaaaaaaaaaaaaaaaaa", "resend")).toBeNull();
    store.insertEvent({ ...base, eventId: "e1", name: "resend", at: 1000 });
    store.insertEvent({ ...base, eventId: "e2", name: "resend", at: 3000 });
    store.insertEvent({ ...base, eventId: "e3", name: "verify", at: 5000 });
    expect(store.lastEventAt("run_aaaaaaaaaaaaaaaaaaaaaa", "resend")).toBe(3000);
  });
});

describe("createSqliteFlowStore(): events, timers and effects", () => {
  let store: FlowStore;
  beforeEach(() => {
    store = createSqliteFlowStore(new Database(":memory:"));
    store.insertRun(sampleRun());
  });

  it("records an event once per run and event id", () => {
    const event = {
      runId: "run_aaaaaaaaaaaaaaaaaaaaaa",
      eventId: "e1",
      name: "submit",
      input: { identifier: "ada" },
      result: { applied: true, state: "otp" },
      actor: null,
      sender: "page" as const,
      at: 1000,
    };
    store.insertEvent(event);
    expect(store.getEvent("run_aaaaaaaaaaaaaaaaaaaaaa", "e1")).toEqual(event);
    expect(store.getEvent("run_aaaaaaaaaaaaaaaaaaaaaa", "e2")).toBeNull();
    expect(() => store.insertEvent(event)).toThrow();
    expect(store.listEvents("run_aaaaaaaaaaaaaaaaaaaaaa")).toEqual([event]);
  });

  it("adds, lists and deletes a run's timers", () => {
    const timer = {
      id: "tmr_1",
      runId: "run_aaaaaaaaaaaaaaaaaaaaaa",
      stateEntry: 1,
      dueAt: 9000,
      target: { state: "identify" },
      leaseUntil: null,
      firedAt: null,
      attempts: 0,
      firstAttemptAt: null,
      lastError: null,
      failedAt: null,
    };
    store.insertTimer(timer);
    store.insertTimer({ ...timer, id: "tmr_2", target: { effect: "nudge" } });
    expect(store.listTimers("run_aaaaaaaaaaaaaaaaaaaaaa")).toEqual([
      timer,
      { ...timer, id: "tmr_2", target: { effect: "nudge" } },
    ]);
    expect(store.deleteTimers("run_aaaaaaaaaaaaaaaaaaaaaa")).toBe(2);
    expect(store.listTimers("run_aaaaaaaaaaaaaaaaaaaaaa")).toEqual([]);
  });

  it("adds and lists a run's effects", () => {
    const effect = {
      id: "eff_1",
      runId: "run_aaaaaaaaaaaaaaaaaaaaaa",
      step: 2,
      name: "send-code",
      args: { accountId: "ada" },
      key: "run:run_aaaaaaaaaaaaaaaaaaaaaa:2:send-code",
      status: "queued" as const,
      attempts: 0,
      nextAt: 1000,
      leaseUntil: null,
      lastError: null,
      createdAt: 1000,
      firstAttemptAt: null,
    };
    store.insertEffect(effect);
    expect(store.listEffects("run_aaaaaaaaaaaaaaaaaaaaaa")).toEqual([effect]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: which database the store uses
// ---------------------------------------------------------------------------

describe("resolveFlowStore(): store selection", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "fast-flow-store-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("no db/index.ts: .fast/flows.db in the project", async () => {
    const resolved = await resolveFlowStore({ root });
    expect(resolved.source).toBe("file");
    expect(resolved.path).toBe(join(root, ".fast/flows.db"));
    expect(existsSync(join(root, ".fast/flows.db"))).toBe(true);
    const check = new Database(join(root, ".fast/flows.db"));
    expect(tableNames(check)).toContain("fast_flow_runs");
    expect(
      (check.query("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode,
    ).toBe("wal");
    check.close();
    resolved.store.close();
  });

  it("db/index.ts exporting a createDb() instance: the app's database", async () => {
    const dbFile = join(root, "app.sqlite");
    await mkdir(join(root, "db"));
    const coreDb = join(import.meta.dir, "../../src/db.ts");
    await writeFile(
      join(root, "db/index.ts"),
      `import { createDb } from ${JSON.stringify(coreDb)};\nexport default createDb({ url: ${JSON.stringify(dbFile)} });\n`,
    );
    const resolved = await resolveFlowStore({ root });
    expect(resolved.source).toBe("app");
    expect(resolved.path).toBe(dbFile);
    expect(existsSync(join(root, ".fast/flows.db"))).toBe(false);
    const check = new Database(dbFile);
    expect(tableNames(check)).toContain("fast_flow_runs");
    check.close();
  });

  it("db/index.ts without a createDb() instance: falls back to .fast/flows.db", async () => {
    await mkdir(join(root, "db"));
    await writeFile(join(root, "db/index.ts"), "export const notADb = 1;\n");
    const resolved = await resolveFlowStore({ root });
    expect(resolved.source).toBe("file");
    resolved.store.close();
  });

  it("an explicit createDb() instance wins", async () => {
    const db = createDb({ url: ":memory:" });
    const resolved = await resolveFlowStore({ root, db });
    expect(resolved.source).toBe("app");
    expect(tableNames(db._db)).toContain("fast_flow_runs");
  });
});
