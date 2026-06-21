import { describe, expect, it } from "bun:test";

import { createAuth } from "../src/create-auth";
import { emailPassword } from "../src/providers";

const SECRET = "guards-test-secret-long-enough-to-pass";

function makeAuth(pages?: { login?: string; dashboard?: string }) {
  return createAuth({
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: SECRET },
    ...(pages ? { pages } : {}),
  });
}

function ctx(opts: {
  path?: string;
  session?: unknown;
  user?: { role?: string; plan?: string } | null;
}) {
  return {
    request: new Request(`http://localhost${opts.path ?? "/"}`),
    session: opts.session,
    user: opts.user ?? null,
  };
}

// ---------------------------------------------------------------------------
// Task 3: route guards
// ---------------------------------------------------------------------------
describe("auth.required", () => {
  it("redirects to /login with redirect_to when no session", () => {
    const auth = makeAuth();
    const res = auth.required(ctx({ path: "/dashboard" }));
    expect(res).toBeInstanceOf(Response);
    expect(res?.status).toBe(302);
    const loc = res?.headers.get("Location") ?? "";
    expect(loc.startsWith("/login")).toBe(true);
    expect(loc).toContain(`redirect_to=${encodeURIComponent("/dashboard")}`);
  });

  it("proceeds (undefined) when a session exists", () => {
    const auth = makeAuth();
    expect(auth.required(ctx({ session: { id: "s1" } }))).toBeUndefined();
  });
});

describe("auth.guest", () => {
  it("redirects to /dashboard when a session exists", () => {
    const auth = makeAuth();
    const res = auth.guest(ctx({ session: { id: "s1" } }));
    expect(res?.status).toBe(302);
    expect(res?.headers.get("Location")).toBe("/dashboard");
  });

  it("proceeds when no session", () => {
    const auth = makeAuth();
    expect(auth.guest(ctx({}))).toBeUndefined();
  });
});

describe("auth.role(role)", () => {
  it("proceeds when the user has the role", () => {
    const auth = makeAuth();
    expect(auth.role("admin")(ctx({ user: { role: "admin" } }))).toBeUndefined();
  });

  it("returns 401 when the role does not match", () => {
    const auth = makeAuth();
    expect(auth.role("admin")(ctx({ user: { role: "user" } }))?.status).toBe(401);
  });

  it("returns 401 when there is no user", () => {
    const auth = makeAuth();
    expect(auth.role("admin")(ctx({ user: null }))?.status).toBe(401);
  });
});

describe("auth.plan(plan)", () => {
  it("proceeds when the user has the plan", () => {
    const auth = makeAuth();
    expect(auth.plan("pro")(ctx({ user: { plan: "pro" } }))).toBeUndefined();
  });

  it("returns 402 when the plan does not match", () => {
    const auth = makeAuth();
    expect(auth.plan("pro")(ctx({ user: { plan: "free" } }))?.status).toBe(402);
  });
});

describe("guard redirect targets are configurable via pages", () => {
  it("uses custom login and dashboard paths", () => {
    const auth = makeAuth({ login: "/signin", dashboard: "/app" });
    const required = auth.required(ctx({ path: "/secret" }));
    expect(required?.headers.get("Location")?.startsWith("/signin")).toBe(true);

    const guest = auth.guest(ctx({ session: { id: "s1" } }));
    expect(guest?.headers.get("Location")).toBe("/app");
  });
});
