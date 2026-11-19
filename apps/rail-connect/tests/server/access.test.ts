import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { Fast } from "@fast/core";
import { withRequestContext } from "@fast/core/server";

import { canSeeZone, requireStaff } from "../../server/admin/access.server";
import { audit } from "../../server/admin/audit.server";
import { db } from "../helpers/db";

function as<T>(user: unknown, fn: () => T): Promise<T> {
  return withRequestContext(new Request("http://localhost/admin"), async () => {
    if (Fast.server !== null) Fast.server.user = user;
    return fn();
  });
}

describe("requireStaff()", () => {
  it("refuses nobody signed in and passengers", async () => {
    await expect(as(null, () => requireStaff())).rejects.toThrow();
    await expect(
      as({ id: 1, role: "passenger", zone: null }, () => requireStaff()),
    ).rejects.toThrow();
  });

  it("admits operators and admins", async () => {
    expect(await as({ id: 2, role: "operator", zone: "WR" }, () => requireStaff())).toMatchObject({
      role: "operator",
      zone: "WR",
    });
    expect(await as({ id: 3, role: "admin", zone: null }, () => requireStaff())).toMatchObject({
      role: "admin",
    });
  });
});

describe("canSeeZone()", () => {
  it("an operator sees their own zone only; an admin sees all", () => {
    expect(canSeeZone({ id: 2, role: "operator", zone: "WR" }, "WR")).toBe(true);
    expect(canSeeZone({ id: 2, role: "operator", zone: "WR" }, "NR")).toBe(false);
    expect(canSeeZone({ id: 2, role: "operator", zone: "WR" }, null)).toBe(false);
    expect(canSeeZone({ id: 3, role: "admin", zone: null }, "NR")).toBe(true);
  });
});

describe("audit()", () => {
  it("records who did what, before and after, inside the caller's transaction", () => {
    db._db.transaction(() => {
      audit(db._db, {
        actor: 3,
        action: "role.change",
        entity: "user",
        entityId: "17",
        before: { role: "passenger" },
        after: { role: "operator" },
      });
    })();
    const row = db._db
      .query(
        "SELECT actor, action, entity, entity_id AS entityId, before, after FROM audit_log WHERE entity_id = '17'",
      )
      .get() as Record<string, unknown>;
    expect(row).toEqual({
      actor: 3,
      action: "role.change",
      entity: "user",
      entityId: "17",
      before: '{"role":"passenger"}',
      after: '{"role":"operator"}',
    });
  });
});
