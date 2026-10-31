import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { limits } from "../../configs/limits.config";
import { call, user } from "../helpers/rpc";

describe("planner limit", () => {
  it("a user past the planner limit is told when to come back; another user is not", async () => {
    const busy = user("passenger");
    const plan = [{ from: "BCT", to: "NDLS", date: "2027-06-01", cls: "3A" }];
    let last = await call("server/planner.server.ts", "planDirect", plan, { as: busy });
    for (let i = 0; i < limits.planner.limit; i++) {
      last = await call("server/planner.server.ts", "planDirect", plan, { as: busy });
    }
    expect(last.error).toMatch(/^Too many requests\. Try again in \d+ seconds?\.$/);
    const other = await call("server/planner.server.ts", "planDirect", plan, {
      as: user("passenger"),
    });
    expect(other.ok).toBe(true);
  });
});
