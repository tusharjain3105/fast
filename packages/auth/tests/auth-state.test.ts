import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "@fast/core";

import { createAuthState } from "../src/auth-state";

// ---------------------------------------------------------------------------
// Task 4: Reactive auth state
// ---------------------------------------------------------------------------

const fakeUser = {
  id: "u1",
  email: "alice@example.com",
  emailVerified: true,
  name: "Alice",
  createdAt: new Date("2024-01-01"),
  updatedAt: new Date("2024-01-01"),
};

const fakeSession = {
  id: "s1",
  userId: "u1",
  expiresAt: new Date("2025-01-01"),
  createdAt: new Date("2024-01-01"),
};

describe("createAuthState() — initial values", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("user.value is null initially", () => {
    const { user } = createAuthState();
    expect(user.value).toBeNull();
  });

  it("session.value is null initially", () => {
    const { session } = createAuthState();
    expect(session.value).toBeNull();
  });

  it("signedIn.value is false initially (user is null)", () => {
    const { signedIn } = createAuthState();
    expect(signedIn.value).toBe(false);
  });

  it("loading.value is false initially", () => {
    const { loading } = createAuthState();
    expect(loading.value).toBe(false);
  });
});

describe("createAuthState() — sign-in simulation", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("signedIn.value becomes true after user is set", () => {
    const { user, signedIn } = createAuthState();
    // Access signedIn.value first to register dependency, then update user.
    expect(signedIn.value).toBe(false);
    user.value = fakeUser;
    expect(signedIn.value).toBe(true);
  });

  it("user.value holds the signed-in user after assignment", () => {
    const { user } = createAuthState();
    user.value = fakeUser;
    expect(user.value).toEqual(fakeUser);
  });

  it("session.value holds the session after assignment", () => {
    const { session } = createAuthState();
    session.value = fakeSession;
    expect(session.value).toEqual(fakeSession);
  });
});

describe("createAuthState() — sign-out simulation", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("signedIn.value becomes false after user is set back to null", () => {
    const { user, signedIn } = createAuthState();
    user.value = fakeUser;
    expect(signedIn.value).toBe(true);
    user.value = null;
    expect(signedIn.value).toBe(false);
  });

  it("user.value is null after sign-out", () => {
    const { user } = createAuthState();
    user.value = fakeUser;
    user.value = null;
    expect(user.value).toBeNull();
  });
});

describe("createAuthState() — loading state", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("loading can be toggled true then false", () => {
    const { loading } = createAuthState();
    loading.value = true;
    expect(loading.value).toBe(true);
    loading.value = false;
    expect(loading.value).toBe(false);
  });
});

describe("createAuthState() — subscriptions", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("user.subscribe fires when user changes", () => {
    const { user } = createAuthState();
    const received: (typeof fakeUser | null)[] = [];
    user.subscribe((v) => received.push(v));
    user.value = fakeUser;
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(fakeUser);
  });

  it("signedIn.subscribe fires when user changes", () => {
    const { user, signedIn } = createAuthState();
    const received: boolean[] = [];
    signedIn.subscribe((v) => received.push(v));
    user.value = fakeUser;
    expect(received).toContain(true);
  });
});

describe("createAuthState() — SSR mode", () => {
  it("values are readable during SSR (subscriptions are no-ops)", () => {
    // _setSSR(true) is the default in Bun test environment
    const { user, signedIn, loading } = createAuthState();
    expect(user.value).toBeNull();
    expect(signedIn.value).toBe(false);
    expect(loading.value).toBe(false);
  });
});
