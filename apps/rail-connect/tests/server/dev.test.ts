import { describe, expect, it } from "bun:test";

import { devToolsEnabled } from "../../server/dev";

describe("devToolsEnabled()", () => {
  it("needs RAIL_DEV_TOOLS=1, and under production a second, explicit switch", () => {
    expect(devToolsEnabled({})).toBe(false);
    expect(devToolsEnabled({ RAIL_DEV_TOOLS: "1" })).toBe(true);
    expect(devToolsEnabled({ RAIL_DEV_TOOLS: "1", NODE_ENV: "production" })).toBe(false);
    expect(
      devToolsEnabled({
        RAIL_DEV_TOOLS: "1",
        NODE_ENV: "production",
        RAIL_DEV_TOOLS_IN_PRODUCTION: "1",
      }),
    ).toBe(true);
  });
});
