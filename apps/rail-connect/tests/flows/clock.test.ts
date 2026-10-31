import { describe, expect, it } from "bun:test";

import { testFlow } from "@fast/core/testing";

import { clock, TICKS_PER_RUN } from "../../flows/clock.flow";

describe("clock flow", () => {
  it("ticks once a minute", async () => {
    const t = testFlow(clock, { key: { slot: 1 } });
    await t.start({ slot: 1 });
    await t.advance("1m");
    await t.advance("1m");
    expect(t.effects.names().filter((name) => name === "tick")).toHaveLength(3);
  });

  it("ends after an hour and starts the next hour's clock", async () => {
    const t = testFlow(clock, { key: { slot: 7 } });
    await t.start({ slot: 7 });
    for (let minute = 0; minute < TICKS_PER_RUN; minute++) await t.advance("1m");
    expect(t.state).toBe(`step${TICKS_PER_RUN + 1}`);
    const next = await t.server.get({ slot: 8 });
    expect(next).not.toBeNull();
  });
});
