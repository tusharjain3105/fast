import { describe, expect, it } from "bun:test";

import { emptyMask, isFree, occupy, release } from "../../server/domain/segments";

describe("segment masks", () => {
  it("an empty mask is free everywhere", () => {
    const mask = emptyMask(20);
    expect(isFree(mask, 0, 20)).toBe(true);
  });

  it("a berth sold A to C is busy on A-B and B-C, free from C on", () => {
    const sold = occupy(emptyMask(5), 0, 2);
    expect(isFree(sold, 0, 1)).toBe(false);
    expect(isFree(sold, 1, 2)).toBe(false);
    expect(isFree(sold, 2, 5)).toBe(true);
    expect(isFree(sold, 1, 3)).toBe(false);
  });

  it("occupy returns a new mask and leaves the old one alone", () => {
    const before = emptyMask(9);
    const after = occupy(before, 3, 9);
    expect(isFree(before, 3, 9)).toBe(true);
    expect(isFree(after, 8, 9)).toBe(false);
  });

  it("release frees exactly the released segments", () => {
    const mask = occupy(occupy(emptyMask(10), 0, 4), 6, 10);
    const freed = release(mask, 0, 4);
    expect(isFree(freed, 0, 6)).toBe(true);
    expect(isFree(freed, 6, 7)).toBe(false);
  });

  it("works across byte boundaries", () => {
    const mask = occupy(emptyMask(30), 7, 17);
    expect(isFree(mask, 0, 7)).toBe(true);
    expect(isFree(mask, 16, 17)).toBe(false);
    expect(isFree(mask, 17, 30)).toBe(true);
  });
});
