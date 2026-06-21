import { describe, expect, it } from "bun:test";

import { createSession } from "../src/create-session";
import { ConfigError } from "../src/errors";

// ---------------------------------------------------------------------------
// Task 1: createSession() factory
// ---------------------------------------------------------------------------

const VALID_SECRET = "a".repeat(32);

describe("createSession() — config validation", () => {
  it("throws ConfigError when secret is shorter than 32 characters", () => {
    expect(() => createSession({ adapter: "cookie", secret: "short" })).toThrow(ConfigError);
    expect(() => createSession({ adapter: "cookie", secret: "short" })).toThrow(
      "at least 32 characters",
    );
  });

  it("throws ConfigError for exactly 31 characters", () => {
    expect(() => createSession({ adapter: "cookie", secret: "a".repeat(31) })).toThrow(ConfigError);
  });

  it("accepts secret of exactly 32 characters", () => {
    expect(() => createSession({ adapter: "cookie", secret: VALID_SECRET })).not.toThrow();
  });
});

describe("createSession() — defaults", () => {
  it("applies default maxAge of 604800", () => {
    const session = createSession({ adapter: "cookie", secret: VALID_SECRET });
    expect(session.config.maxAge).toBe(604800);
  });

  it("applies default sameSite of 'lax'", () => {
    const session = createSession({ adapter: "cookie", secret: VALID_SECRET });
    expect(session.config.sameSite).toBe("lax");
  });

  it("applies default secure based on NODE_ENV (non-production = false)", () => {
    const original = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "development";
    const session = createSession({ adapter: "cookie", secret: VALID_SECRET });
    expect(session.config.secure).toBe(false);
    Bun.env.NODE_ENV = original;
  });

  it("auto-enables secure in production", () => {
    const original = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "production";
    const session = createSession({ adapter: "cookie", secret: VALID_SECRET });
    expect(session.config.secure).toBe(true);
    Bun.env.NODE_ENV = original;
  });

  it("respects explicit secure: false override", () => {
    const session = createSession({ adapter: "cookie", secret: VALID_SECRET, secure: false });
    expect(session.config.secure).toBe(false);
  });

  it("applies explicit maxAge override", () => {
    const session = createSession({ adapter: "cookie", secret: VALID_SECRET, maxAge: 3600 });
    expect(session.config.maxAge).toBe(3600);
  });
});

describe("createSession() — returned API", () => {
  it("returns object with get, set, and destroy methods", () => {
    const session = createSession({ adapter: "cookie", secret: VALID_SECRET });
    expect(typeof session.get).toBe("function");
    expect(typeof session.set).toBe("function");
    expect(typeof session.destroy).toBe("function");
  });
});
