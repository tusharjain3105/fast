import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { createRequestGate, DRY_RUN_HEADER, runInRollback } from "../src/studio/dry-run";

const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms));

function req(token?: string): Request {
  return new Request("http://localhost/x", {
    headers: token === undefined ? {} : { [DRY_RUN_HEADER]: token },
  });
}

// ---------------------------------------------------------------------------
// PRD-82 Task 2: while a dry run holds the gate, other requests wait
// ---------------------------------------------------------------------------
describe("createRequestGate() — holding other requests", () => {
  it("lets requests straight through when nothing holds it", async () => {
    const gate = createRequestGate();
    const start = performance.now();
    await gate.wait(req());
    expect(performance.now() - start).toBeLessThan(5);
  });

  it("makes other requests wait until the hold ends, but not the dry run's own", async () => {
    const gate = createRequestGate();
    const order: string[] = [];
    const held = gate.hold(async (token) => {
      await gate.wait(req(token));
      order.push("own request");
      await tick(20);
      order.push("dry run done");
      return "result";
    });
    await tick();
    const other = gate.wait(req()).then(() => order.push("other request"));
    expect(await held).toBe("result");
    await other;
    expect(order).toEqual(["own request", "dry run done", "other request"]);
  });

  it("runs dry runs one at a time", async () => {
    const gate = createRequestGate();
    const order: string[] = [];
    const a = gate.hold(async () => {
      order.push("a start");
      await tick(15);
      order.push("a end");
    });
    const b = gate.hold(async () => {
      order.push("b start");
    });
    await Promise.all([a, b]);
    expect(order).toEqual(["a start", "a end", "b start"]);
  });

  it("stops waiting after the timeout and records that isolation broke", async () => {
    const gate = createRequestGate({ timeoutMs: 10 });
    const seen = { breached: false };
    await gate.hold(async (_token, isolation) => {
      await gate.wait(req());
      seen.breached = isolation.breached;
    });
    expect(seen.breached).toBe(true);
  });

  it("releases the gate when the dry run throws", async () => {
    const gate = createRequestGate();
    await expect(
      gate.hold(async () => {
        throw new Error("call failed");
      }),
    ).rejects.toThrow("call failed");
    const start = performance.now();
    await gate.wait(req());
    expect(performance.now() - start).toBeLessThan(5);
  });
});

// ---------------------------------------------------------------------------
// PRD-82 Task 2: a dry run's writes are rolled back
// ---------------------------------------------------------------------------
describe("runInRollback() — writes undone", () => {
  function db(): Database {
    const d = new Database(":memory:");
    d.run("CREATE TABLE todos (id INTEGER PRIMARY KEY, title TEXT)");
    d.run("INSERT INTO todos (title) VALUES ('kept')");
    return d;
  }
  const count = (d: Database): number =>
    (d.query("SELECT count(*) AS n FROM todos").get() as { n: number }).n;

  it("returns the call's result and leaves the table as it was", async () => {
    const d = db();
    const result = await runInRollback(d, async () => {
      d.run("INSERT INTO todos (title) VALUES ('dry')");
      expect(count(d)).toBe(2);
      return "inserted";
    });
    expect(result).toBe("inserted");
    expect(count(d)).toBe(1);
  });

  it("rolls back when the call throws", async () => {
    const d = db();
    await expect(
      runInRollback(d, async () => {
        d.run("DELETE FROM todos");
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(count(d)).toBe(1);
  });

  it("lets the app's own nested transaction work inside, and still rolls it back", async () => {
    const d = db();
    await runInRollback(d, async () => {
      d.transaction(() => d.run("INSERT INTO todos (title) VALUES ('nested')"))();
    });
    expect(count(d)).toBe(1);
  });

  it("keeps a concurrent request's write, because the gate holds it until the rollback", async () => {
    const d = db();
    const gate = createRequestGate();
    const dry = gate.hold((token) =>
      runInRollback(d, async () => {
        await gate.wait(req(token));
        d.run("INSERT INTO todos (title) VALUES ('dry')");
        await tick(20);
      }),
    );
    await tick();
    const concurrent = gate.wait(req()).then(() => {
      d.run("INSERT INTO todos (title) VALUES ('real')");
    });
    await Promise.all([dry, concurrent]);
    expect(d.query("SELECT title FROM todos ORDER BY id").all()).toEqual([
      { title: "kept" },
      { title: "real" },
    ]);
  });

  it("refuses to start when a transaction is already open, rather than breaking it", async () => {
    const d = db();
    d.run("BEGIN");
    await expect(runInRollback(d, async () => "x")).rejects.toThrow(/already in a transaction/);
    d.run("ROLLBACK");
  });
});
