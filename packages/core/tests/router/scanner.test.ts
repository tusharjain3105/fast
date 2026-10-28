import { describe, expect, it } from "bun:test";

import { convertSegment } from "../../src/router/scanner";

describe("convertSegment() - path segments", () => {
  it("converts path segments into dynamic and catch-all forms", () => {
    expect(convertSegment("about")).toBe("about");
    expect(convertSegment("index")).toBe("");
    expect(convertSegment("[id]")).toBe(":id");
    expect(convertSegment("[...slug]")).toBe("*slug");
  });
});
