import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { createRpcTester } from "../../src/testing";

const ROOT = join(import.meta.dir, "..", "fixtures", "rpc-app");
const MODULE = "server/notes.server.ts";

// ---------------------------------------------------------------------------
// PRD-82 Task 4: tests call server functions through the endpoint
// ---------------------------------------------------------------------------
describe("createRpcTester() — through the endpoint", () => {
  const app = createRpcTester({ root: ROOT });

  it("runs the app's middleware, so cookies become the session", async () => {
    expect((await app.call(MODULE, "whoami")).value).toBeNull();
    const res = await app.call(MODULE, "whoami", [], { cookie: "user=ada" });
    expect(res).toMatchObject({ status: 200, ok: true, value: "ada" });
  });

  it("answers what the middleware answers when it refuses", async () => {
    const res = await app.call(MODULE, "whoami", [], { cookie: "blocked=1" });
    expect(res).toMatchObject({ status: 401, ok: false, error: "Unauthorized" });
  });

  it("encodes arguments and decodes values with the rpc codec", async () => {
    const at = new Date("2026-10-10T00:00:00Z");
    const res = await app.call<{ at: Date; year: number }>(MODULE, "stamp", [at]);
    expect(res.value?.at).toBeInstanceOf(Date);
    expect(res.value?.year).toBe(2026);
  });

  it("reports a thrown error by its message", async () => {
    expect(await app.call(MODULE, "fail")).toMatchObject({
      status: 500,
      ok: false,
      error: "the notes table is on fire",
    });
  });

  it("refuses a function that is not an rpc() export, naming it", async () => {
    await expect(app.call(MODULE, "nope")).rejects.toThrow(
      "server/notes.server.ts has no rpc() export named nope",
    );
  });

  it("rolls a call's writes back when asked to", async () => {
    const { default: db } = await import(join(ROOT, "db", "index.ts"));
    const before = (await app.call<number>(MODULE, "addNote", ["kept"])).value ?? 0;
    const inside = await app.call<number>(MODULE, "addNote", ["dry"], { rollback: db });
    expect(inside.value).toBe(before + 1);
    const after = (db._db.query("SELECT count(*) AS n FROM notes").get() as { n: number }).n;
    expect(after).toBe(before);
  });
});
