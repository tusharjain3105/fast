import { describe, expect, it } from "bun:test";

import { resolveSessionSecret } from "../../server/auth/secret";

describe("resolveSessionSecret()", () => {
  it("uses a dev secret outside production when none is set", () => {
    expect(resolveSessionSecret({ NODE_ENV: "development" }).length).toBeGreaterThanOrEqual(32);
    expect(
      resolveSessionSecret({ NODE_ENV: "development", SESSION_SECRET: "" }).length,
    ).toBeGreaterThanOrEqual(32);
  });

  it("refuses to start production without a long secret", () => {
    expect(() => resolveSessionSecret({ NODE_ENV: "production" })).toThrow(/SESSION_SECRET/);
    expect(() =>
      resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: "short" }),
    ).toThrow();
    const strong = "x".repeat(40);
    expect(resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: strong })).toBe(strong);
  });
});
