import { describe, expect, it } from "bun:test";

import { createStudioHandler, type StudioDbProvider } from "../src/studio";

// A fake provider recording calls and returning canned shapes.
function fakeProvider(): { provider: StudioDbProvider; calls: string[] } {
  const calls: string[] = [];
  const provider: StudioDbProvider = {
    async getInfo() {
      calls.push("getInfo");
      return { available: true, adapter: "sqlite", url: ":memory:" };
    },
    async getSchema() {
      calls.push("getSchema");
      return {
        available: true,
        tables: [{ name: "users", columns: [], rowCount: 2 }],
        fkEdges: [],
      };
    },
    async getMigrations() {
      calls.push("getMigrations");
      return {
        available: true,
        migrations: [{ filename: "001.sql", status: "applied", hasDown: true }],
      };
    },
    async runQuery(sql, dangerousWrite) {
      calls.push(`runQuery:${sql}:${dangerousWrite}`);
      return { columns: ["x"], rows: [{ x: 1 }], durationMs: 1 };
    },
    async migrate() {
      calls.push("migrate");
      return { ok: true };
    },
    async rollback() {
      calls.push("rollback");
      return { ok: true };
    },
    async seed(reset) {
      calls.push(`seed:${reset}`);
      return { ok: true };
    },
  };
  return { provider, calls };
}

// ---------------------------------------------------------------------------
// PRD-30 Task 2 + 3: DB endpoints
// ---------------------------------------------------------------------------
describe("Studio handler — database endpoints", () => {
  it("serves GET /api/db, /schema, /migrations as JSON", async () => {
    const { provider } = fakeProvider();
    const handler = createStudioHandler({ enabled: true, dbProvider: provider });

    const info = (await handler(new Request("http://x/__studio/api/db"))) as Response;
    expect((await info.json()).available).toBe(true);

    const schema = (await handler(new Request("http://x/__studio/api/db/schema"))) as Response;
    expect((await schema.json()).tables[0].name).toBe("users");

    const migs = (await handler(new Request("http://x/__studio/api/db/migrations"))) as Response;
    expect((await migs.json()).migrations[0].filename).toBe("001.sql");
  });

  it("runs a query from the POST body and forwards the dangerousWrite flag", async () => {
    const { provider, calls } = fakeProvider();
    const handler = createStudioHandler({ enabled: true, dbProvider: provider });

    const res = (await handler(
      new Request("http://x/__studio/api/db/query", {
        method: "POST",
        body: JSON.stringify({ sql: "SELECT 1", dangerousWrite: true }),
      }),
    )) as Response;
    const body = await res.json();
    expect(body.rows).toEqual([{ x: 1 }]);
    expect(calls).toContain("runQuery:SELECT 1:true");
  });

  it("wires migrate / rollback / seed POST actions", async () => {
    const { provider, calls } = fakeProvider();
    const handler = createStudioHandler({ enabled: true, dbProvider: provider });

    await handler(new Request("http://x/__studio/api/db/migrate", { method: "POST" }));
    await handler(new Request("http://x/__studio/api/db/rollback", { method: "POST" }));
    await handler(
      new Request("http://x/__studio/api/db/seed", {
        method: "POST",
        body: JSON.stringify({ reset: true }),
      }),
    );
    expect(calls).toEqual(expect.arrayContaining(["migrate", "rollback", "seed:true"]));
  });

  it("does not expose DB endpoints when no provider is configured", async () => {
    const handler = createStudioHandler({ enabled: true });
    const res = (await handler(new Request("http://x/__studio/api/db"))) as Response;
    expect(res.status).toBe(404);
  });
});
