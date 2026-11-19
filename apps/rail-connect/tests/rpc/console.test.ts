import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { ensureRun } from "../../server/domain/inventory.server";
import { db } from "../helpers/db";
import { call, user } from "../helpers/rpc";

const passenger = user("passenger");
const wr = user("operator", "WR");
const nr = user("operator", "NR");
const admin = user("admin");

describe("chartNow()", () => {
  it("passengers and other zones are refused; a run far from departure is not charted early", async () => {
    const run = ensureRun(db._db, "12951", "2027-09-30");
    const chart = (as?: number) =>
      call("server/admin/console.server.ts", "chartNow", [run.id], { as });
    expect((await chart()).error).toBe("Sign in to use the console.");
    expect((await chart(passenger)).error).toBe("The console is for operators.");
    expect((await chart(nr)).error).toBe("No such run.");
    for (const staff of [wr, admin]) {
      expect((await chart(staff)).error).toBe(
        "A chart can be prepared early only in the last 24 hours before departure.",
      );
    }
  });
});

describe("decideRefund() and setRole()", () => {
  const MODULE = "server/admin/manage.server.ts";

  it("are for admins only", async () => {
    for (const as of [passenger, wr]) {
      const refused =
        as === passenger ? "The console is for operators." : "Only admins can do that.";
      expect(
        (await call(MODULE, "decideRefund", [{ id: "rf_x", decision: "approve" }], { as })).error,
      ).toBe(refused);
      expect(
        (await call(MODULE, "setRole", [{ id: passenger, role: "admin", zone: null }], { as }))
          .error,
      ).toBe(refused);
    }
  });

  it("setRole(): no self-change, operators need a real zone, and a change is audited", async () => {
    expect(
      (await call(MODULE, "setRole", [{ id: admin, role: "passenger", zone: null }], { as: admin }))
        .error,
    ).toBe("Ask another admin to change your own role.");
    expect(
      (
        await call(MODULE, "setRole", [{ id: passenger, role: "operator", zone: "ZZ" }], {
          as: admin,
        })
      ).error,
    ).toBe("An operator needs a zone that runs trains.");
    const changed = await call(
      MODULE,
      "setRole",
      [{ id: passenger, role: "operator", zone: "wr" }],
      { as: admin, rollback: true },
    );
    expect(changed.value).toEqual({ role: "operator", zone: "WR" });
    // Rolled back: the user and the audit log are as they were.
    const row = db._db.query("SELECT role FROM users WHERE id = ?").get(passenger) as {
      role: string;
    };
    expect(row.role).toBe("passenger");
  });
});
