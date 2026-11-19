import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { call, user } from "../helpers/rpc";

describe("whoAmI()", () => {
  it("answers null signed out, and the role signed in", async () => {
    expect((await call("server/me.server.ts", "whoAmI", [])).value).toBeNull();
    const operator = user("operator", "WR");
    expect((await call("server/me.server.ts", "whoAmI", [], { as: operator })).value).toMatchObject(
      {
        role: "operator",
      },
    );
  });
});
