import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "@fast/core";

import { createAuth } from "../src/create-auth";
import { ConfigError } from "../src/errors";
import { emailPassword } from "../src/providers";

// ---------------------------------------------------------------------------
// Task 1: createAuth() factory — config validation + API shape
// ---------------------------------------------------------------------------

const VALID_SECRET = "a".repeat(32);

const baseConfig = () => ({
  providers: [emailPassword()],
  session: { adapter: "cookie" as const, secret: VALID_SECRET },
});

describe("createAuth() — config validation", () => {
  it("throws ConfigError when secret is empty string", () => {
    expect(() =>
      createAuth({ providers: [emailPassword()], session: { adapter: "cookie", secret: "" } }),
    ).toThrow(ConfigError);
  });

  it("throws ConfigError when secret is shorter than 32 characters", () => {
    expect(() =>
      createAuth({
        providers: [emailPassword()],
        session: { adapter: "cookie", secret: "short" },
      }),
    ).toThrow(ConfigError);
    expect(() =>
      createAuth({
        providers: [emailPassword()],
        session: { adapter: "cookie", secret: "short" },
      }),
    ).toThrow("at least 32 characters");
  });

  it("throws ConfigError for exactly 31 characters", () => {
    expect(() =>
      createAuth({
        providers: [emailPassword()],
        session: { adapter: "cookie", secret: "a".repeat(31) },
      }),
    ).toThrow(ConfigError);
  });

  it("accepts secret of exactly 32 characters", () => {
    expect(() => createAuth(baseConfig())).not.toThrow();
  });

  it("accepts secret longer than 32 characters", () => {
    expect(() =>
      createAuth({
        providers: [emailPassword()],
        session: { adapter: "cookie", secret: "a".repeat(64) },
      }),
    ).not.toThrow();
  });
});

describe("createAuth() — returned API shape", () => {
  // The .value setters are browser writes; on the server state() is constant (PRD-117).
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("returns an object with plugin, user, session, signedIn, and loading", () => {
    const auth = createAuth(baseConfig());

    expect(typeof auth.plugin).toBe("function");
    expect(auth.user).toBeDefined();
    expect(auth.session).toBeDefined();
    expect(auth.signedIn).toBeDefined();
    expect(auth.loading).toBeDefined();
  });

  it("auth.user.value is null initially", () => {
    const auth = createAuth(baseConfig());
    expect(auth.user.value).toBeNull();
  });

  it("auth.session.value is null initially", () => {
    const auth = createAuth(baseConfig());
    expect(auth.session.value).toBeNull();
  });

  it("auth.signedIn.value is false when user is null", () => {
    const auth = createAuth(baseConfig());
    expect(auth.signedIn.value).toBe(false);
  });

  it("auth.loading.value is false initially", () => {
    const auth = createAuth(baseConfig());
    expect(auth.loading.value).toBe(false);
  });

  it("auth.user supports reactive updates via .value setter", () => {
    const auth = createAuth(baseConfig());
    const fakeUser = {
      id: "u1",
      email: "user@example.com",
      emailVerified: true,
      name: "Alice",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    auth.user.value = fakeUser;
    expect(auth.user.value).toEqual(fakeUser);
  });

  it("auth.user.value setter accepts null (sign-out)", () => {
    const auth = createAuth(baseConfig());
    auth.user.value = {
      id: "u1",
      email: "user@example.com",
      emailVerified: true,
      name: "Alice",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    auth.user.value = null;
    expect(auth.user.value).toBeNull();
  });
});

describe("createAuth() — emailPassword provider options", () => {
  it("accepts emailPassword with no options", () => {
    expect(() =>
      createAuth({
        providers: [emailPassword()],
        session: { adapter: "cookie", secret: VALID_SECRET },
      }),
    ).not.toThrow();
  });

  it("accepts emailPassword({ verification: true, resetPassword: true })", () => {
    expect(() =>
      createAuth({
        providers: [emailPassword({ verification: true, resetPassword: true })],
        session: { adapter: "cookie", secret: VALID_SECRET },
      }),
    ).not.toThrow();
  });
});
