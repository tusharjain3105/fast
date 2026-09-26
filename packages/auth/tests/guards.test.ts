import { describe, expect, it } from "bun:test";

import { isRedirectResponse, type Middleware, type MiddlewareContext } from "@fast/core/server";

import { createAuth } from "../src/create-auth";
import { createGuards, requireAuth, requireGuest, requirePlan, requireRole } from "../src/guards";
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

// ---------------------------------------------------------------------------
// PRD-48: the same guards as middleware
// ---------------------------------------------------------------------------

function middlewareCtx(opts: Parameters<typeof ctx>[0]): MiddlewareContext {
  const path = opts.path ?? "/";
  const request = new Request(`http://localhost${path}`);
  return {
    cookies: {} as MiddlewareContext["cookies"],
    headers: {},
    styles: new Set<string>(),
    session: opts.session ?? null,
    user: opts.user ?? null,
    locale: "en",
    request,
    url: new URL(request.url),
  };
}

/** Runs a middleware and reports whether it let the request through. */
async function run(
  middleware: Middleware,
  context: MiddlewareContext,
): Promise<{ passed: boolean; response: Response | undefined }> {
  let passed = false;
  const response = await middleware(context, async () => {
    passed = true;
    return new Response("downstream");
  });
  return { passed, response: passed ? undefined : response };
}

function sameRefusal(a: Response | undefined, b: Response | undefined): void {
  expect(a?.status).toBe(b?.status);
  expect(a?.headers.get("Location")).toBe(b?.headers.get("Location"));
}

describe("requireAuth / requireGuest / requireRole / requirePlan - middleware", () => {
  const guards = createGuards({ login: "/login", dashboard: "/dashboard" });

  const scenarios = [
    { name: "no session", opts: { path: "/dashboard?tab=1" } },
    { name: "a session, no user", opts: { session: { id: "s1" } } },
    {
      name: "an admin on pro",
      opts: { session: { id: "s1" }, user: { role: "admin", plan: "pro" } },
    },
    {
      name: "a user on free",
      opts: { session: { id: "s1" }, user: { role: "user", plan: "free" } },
    },
  ];

  for (const { name, opts } of scenarios) {
    it(`requireAuth decides as auth.required does - ${name}`, async () => {
      const guard = guards.required(ctx(opts));
      const outcome = await run(requireAuth(), middlewareCtx(opts));
      expect(outcome.passed).toBe(guard === undefined);
      sameRefusal(outcome.response, guard);
    });

    it(`requireGuest decides as auth.guest does - ${name}`, async () => {
      const guard = guards.guest(ctx(opts));
      const outcome = await run(requireGuest(), middlewareCtx(opts));
      expect(outcome.passed).toBe(guard === undefined);
      sameRefusal(outcome.response, guard);
    });

    it(`requireRole decides as auth.role does - ${name}`, async () => {
      const guard = guards.role("admin")(ctx(opts));
      const outcome = await run(requireRole("admin"), middlewareCtx(opts));
      expect(outcome.passed).toBe(guard === undefined);
      sameRefusal(outcome.response, guard);
    });

    it(`requirePlan decides as auth.plan does - ${name}`, async () => {
      const guard = guards.plan("pro")(ctx(opts));
      const outcome = await run(requirePlan("pro"), middlewareCtx(opts));
      expect(outcome.passed).toBe(guard === undefined);
      sameRefusal(outcome.response, guard);
    });
  }

  it("takes custom login and dashboard paths, as createAuth's pages do", async () => {
    const login = await run(requireAuth({ login: "/signin" }), middlewareCtx({ path: "/x" }));
    expect(login.response?.headers.get("Location")).toBe(
      `/signin?redirect_to=${encodeURIComponent("/x")}`,
    );
    const guest = await run(
      requireGuest({ dashboard: "/app" }),
      middlewareCtx({ session: { id: "s1" } }),
    );
    expect(guest.response?.headers.get("Location")).toBe("/app");
  });

  it("returns a refusal the middleware runner treats as a redirect", async () => {
    const outcome = await run(requireAuth(), middlewareCtx({ path: "/admin" }));
    expect(isRedirectResponse(outcome.response as Response)).toBe(true);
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
