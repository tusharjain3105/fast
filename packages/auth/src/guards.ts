// The four auth guards, written once and offered in two shapes.
//
// requireAuth, requireGuest, requireRole and requirePlan are middleware for a
// `_middleware.ts` (PRD-48). createGuards returns the older before-handler
// shape over the same decisions, so the two cannot disagree about who is let
// through.

import type { Middleware } from "@fast/core/server";

import type { AuthGuards, AuthPages, GuardRequestContext } from "./types";

const REDIRECT_STATUS = 302;

/** What a guard reads, whichever shape it was called in. */
interface GuardInput {
  request: Request;
  session?: unknown;
  user?: unknown;
}

/** A guard's decision: a refusal, or undefined to let the request through. */
type Decision = (input: GuardInput) => Response | undefined;

/** Current path + query of a request, used as the redirect_to value. */
function currentPath(request: Request): string {
  try {
    const parsed = new URL(request.url);
    return parsed.pathname + parsed.search;
  } catch {
    return "/";
  }
}

/** The user's value for `field`, or undefined when there is no such user or field. */
function userField(user: unknown, field: "role" | "plan"): unknown {
  if (user === null || typeof user !== "object") return undefined;
  return (user as Record<string, unknown>)[field];
}

function requiredDecision(login: string): Decision {
  return (input) => {
    if (input.session) return undefined;
    const redirectTo = encodeURIComponent(currentPath(input.request));
    return Response.redirect(`${login}?redirect_to=${redirectTo}`, REDIRECT_STATUS);
  };
}

function guestDecision(dashboard: string): Decision {
  return (input) => {
    if (!input.session) return undefined;
    return Response.redirect(dashboard, REDIRECT_STATUS);
  };
}

function roleDecision(requiredRole: string): Decision {
  return (input) => {
    if (Object.is(userField(input.user, "role"), requiredRole)) return undefined;
    return new Response("Forbidden", { status: 401 });
  };
}

function planDecision(requiredPlan: string): Decision {
  return (input) => {
    if (Object.is(userField(input.user, "plan"), requiredPlan)) return undefined;
    return new Response("Payment Required", { status: 402 });
  };
}

function asMiddleware(decide: Decision): Middleware {
  return (ctx, next) => decide(ctx) ?? next();
}

/**
 * Refuses a caller with no session: 302 to the login page, carrying where
 * they were going as `redirect_to`.
 *
 * Reads `ctx.session`, which an earlier middleware (usually the root one)
 * populates. `login` defaults to createAuth's own default.
 */
export function requireAuth(pages: { login?: string } = {}): Middleware {
  return asMiddleware(requiredDecision(pages.login ?? "/login"));
}

/** Sends a caller who already has a session to the dashboard: 302. */
export function requireGuest(pages: { dashboard?: string } = {}): Middleware {
  return asMiddleware(guestDecision(pages.dashboard ?? "/dashboard"));
}

/** Refuses a caller whose `ctx.user.role` is not `role`: 401. */
export function requireRole(role: string): Middleware {
  return asMiddleware(roleDecision(role));
}

/** Refuses a caller whose `ctx.user.plan` is not `plan`: 402. */
export function requirePlan(plan: string): Middleware {
  return asMiddleware(planDecision(plan));
}

/**
 * The same four guards as before-handlers. Each returns a Response to
 * short-circuit the request, or undefined to let it proceed.
 *
 * Built over the same decisions as the middleware, so a guard and a
 * `_middleware.ts` using `requireAuth()` let exactly the same callers through.
 */
export function createGuards(pages: AuthPages): AuthGuards {
  function asGuard(decide: Decision): (ctx: GuardRequestContext) => Response | undefined {
    return (ctx) => decide(ctx);
  }

  return {
    required: asGuard(requiredDecision(pages.login)),
    guest: asGuard(guestDecision(pages.dashboard)),
    role: (role) => asGuard(roleDecision(role)),
    plan: (plan) => asGuard(planDecision(plan)),
  };
}
