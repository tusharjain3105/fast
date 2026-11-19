import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { dashboardFor } from "../../server/admin/dashboard.server";
import { db } from "../helpers/db";

describe("dashboardFor(): open disputes", () => {
  it("counts the zone's disputes that are still open", () => {
    const insert = (id: string, zone: string, status: string): void => {
      db._db.run(
        "INSERT INTO disputes (id, pnr, user_id, zone, category, status, created_at, updated_at) VALUES (?, '6200000001', 1, ?, 'service', ?, 0, 0)",
        [id, zone, status],
      );
    };
    insert("dp_d1", "WR", "awaiting_operator");
    insert("dp_d2", "WR", "escalated");
    insert("dp_d3", "WR", "resolved");
    insert("dp_d4", "NR", "awaiting_operator");
    expect(dashboardFor({ id: 2, role: "operator", zone: "WR" }).openDisputes).toBe(2);
    expect(dashboardFor({ id: 3, role: "operator", zone: "NR" }).openDisputes).toBe(1);
    expect(dashboardFor({ id: 1, role: "admin", zone: null }).openDisputes).toBe(3);
  });
});
