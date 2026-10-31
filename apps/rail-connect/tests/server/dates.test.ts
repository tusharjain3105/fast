import { describe, expect, it } from "bun:test";

import { istDayOf } from "../../server/domain/dates";

describe("istDayOf()", () => {
  it("agrees with Intl's Asia/Kolkata date, including either side of midnight IST", () => {
    const intl = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
    const edges = [
      Date.parse("2026-10-31T18:29:59Z"),
      Date.parse("2026-10-31T18:30:00Z"),
      Date.parse("2027-02-28T18:30:00Z"),
      Date.parse("2028-02-29T00:00:00Z"),
    ];
    let seed = 7;
    const random = Array.from({ length: 500 }, () => {
      seed = (seed * 48_271) % 2_147_483_647;
      return Date.parse("2026-01-01T00:00:00Z") + (seed % 1_000) * 3_600_000 + (seed % 60_000);
    });
    for (const epoch of [...edges, ...random]) expect(istDayOf(epoch)).toBe(intl.format(epoch));
  });
});
