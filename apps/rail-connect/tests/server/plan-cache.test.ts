import "../helpers/db";
import { describe, expect, it } from "bun:test";

import { cachedPlan } from "../../server/domain/planner/cached.server";

describe("cachedPlan()", () => {
  it("works out the same plan once while it is fresh, even for simultaneous asks", async () => {
    let runs = 0;
    const work = async (): Promise<number[]> => {
      runs++;
      await Bun.sleep(20);
      return [1, 2, 3];
    };
    const key = `test:${crypto.randomUUID()}`;
    const answers = await Promise.all([
      cachedPlan(key, work),
      cachedPlan(key, work),
      cachedPlan(key, work),
    ]);
    expect(answers).toEqual([
      [1, 2, 3],
      [1, 2, 3],
      [1, 2, 3],
    ]);
    expect(await cachedPlan(key, work)).toEqual([1, 2, 3]);
    expect(runs).toBe(1);
  });
});
