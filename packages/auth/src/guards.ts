import type { AuthGuards, AuthPages, GuardRequestContext } from "./types";

const REDIRECT_STATUS = 302;

/** Current path + query of a request, used as the redirect_to value. */
function currentPath(request: Request): string {
  try {
    const parsed = new URL(request.url);
    return parsed.pathname + parsed.search;
  } catch {
    return "/";
  }
}

/**
 * Builds the four route guards as Elysia before-handlers. Each returns a Response
 * to short-circuit the request, or undefined to let it proceed.
 *
 *   - required: no session -> 302 to login (with redirect_to)
 *   - guest:    session present -> 302 to dashboard
 *   - role(r):  user.role !== r -> 401
 *   - plan(p):  user.plan !== p -> 402
 *
 * Guards read ctx.session / ctx.user, which a session/user derivation plugin
 * populates earlier in the request pipeline.
 */
export function createGuards(pages: AuthPages): AuthGuards {
  function required(ctx: GuardRequestContext): Response | undefined {
    if (ctx.session) return undefined;
    const redirectTo = encodeURIComponent(currentPath(ctx.request));
    return Response.redirect(`${pages.login}?redirect_to=${redirectTo}`, REDIRECT_STATUS);
  }

  function guest(ctx: GuardRequestContext): Response | undefined {
    if (!ctx.session) return undefined;
    return Response.redirect(pages.dashboard, REDIRECT_STATUS);
  }

  function role(requiredRole: string) {
    return (ctx: GuardRequestContext): Response | undefined => {
      if (ctx.user && ctx.user.role === requiredRole) return undefined;
      return new Response("Forbidden", { status: 401 });
    };
  }

  function plan(requiredPlan: string) {
    return (ctx: GuardRequestContext): Response | undefined => {
      if (ctx.user && ctx.user.plan === requiredPlan) return undefined;
      return new Response("Payment Required", { status: 402 });
    };
  }

  return { required, guest, role, plan };
}
