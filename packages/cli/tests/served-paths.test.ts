import { describe, expect, it } from "bun:test";

import { hasDotSegment } from "../src/served-paths";

describe("hasDotSegment(): paths the dev server refuses", () => {
  it("refuses any dot segment, decoded", () => {
    for (const path of ["/.env", "/%2Eenv", "/lib/.private.ts", "/a/../.env", "/.git/config"]) {
      expect(hasDotSegment(path), path).toBe(true);
    }
    expect(hasDotSegment("/%E0%A4%A")).toBe(true);
  });

  it("allows ordinary paths and public/.well-known", () => {
    for (const path of ["/lib/db.server.ts", "/routes/index.tsx", "/.well-known/security.txt"]) {
      expect(hasDotSegment(path), path).toBe(false);
    }
    expect(hasDotSegment("/.well-known/.env")).toBe(true);
  });
});
