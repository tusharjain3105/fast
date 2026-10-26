import { describe, expect, it } from "bun:test";

import { isRunId, newRunId } from "../../src/flow/ids";

describe("newRunId(): opaque run ids", () => {
  it("is run_ plus 22 base62 characters", () => {
    for (let i = 0; i < 200; i++) expect(newRunId()).toMatch(/^run_[0-9A-Za-z]{22}$/);
  });

  it("does not repeat", () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newRunId()));
    expect(ids.size).toBe(2000);
  });

  it("isRunId(): recognises only the run id shape", () => {
    expect(isRunId(newRunId())).toBe(true);
    expect(isRunId("run_short")).toBe(false);
    expect(isRunId("1042")).toBe(false);
    expect(isRunId(42)).toBe(false);
  });
});
