import { describe, expect, it } from "bun:test";

import { safeNext } from "../../ui/safe-next";

describe("safeNext()", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/bookings")).toBe("/bookings");
    expect(safeNext("/book/12952?date=2026-11-12&from=NDLS")).toBe(
      "/book/12952?date=2026-11-12&from=NDLS",
    );
  });

  it("refuses anything that leaves the site", () => {
    for (const hostile of [
      "//evil.com",
      "/\\evil.com",
      "/\t/evil.com",
      "https://evil.com",
      "javascript:alert(1)",
      "evil.com",
      "/%5Cevil.com",
    ]) {
      expect(safeNext(hostile)).toBe("/");
    }
    expect(safeNext(null)).toBe("/");
  });
});
