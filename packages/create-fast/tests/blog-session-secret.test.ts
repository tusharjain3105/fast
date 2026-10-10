import { describe, expect, it } from "bun:test";

import { resolveSessionSecret } from "../../../apps/starters/blog/session";

describe("blog starter - resolveSessionSecret", () => {
  const strong = "x".repeat(40);

  it("falls back to the dev secret when unset in development", () => {
    expect(resolveSessionSecret({}).length).toBeGreaterThanOrEqual(32);
  });

  it("falls back to the dev secret when empty in development", () => {
    expect(resolveSessionSecret({ SESSION_SECRET: "" }).length).toBeGreaterThanOrEqual(32);
  });

  it("uses a provided secret", () => {
    expect(resolveSessionSecret({ SESSION_SECRET: strong })).toBe(strong);
  });

  it("throws in production when unset or empty", () => {
    expect(() => resolveSessionSecret({ NODE_ENV: "production" })).toThrow(/openssl rand/);
    expect(() => resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: "" })).toThrow(
      /SESSION_SECRET/,
    );
  });

  it("production error says where to put the secret", () => {
    expect(() => resolveSessionSecret({ NODE_ENV: "production" })).toThrow(
      /SESSION_SECRET=\$\(openssl rand -base64 48\)" > \.env/,
    );
  });

  it("throws in production when shorter than 32 characters", () => {
    expect(() => resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: "short" })).toThrow(
      /32/,
    );
  });

  it("accepts a 32+ character secret in production", () => {
    expect(resolveSessionSecret({ NODE_ENV: "production", SESSION_SECRET: strong })).toBe(strong);
  });
});
