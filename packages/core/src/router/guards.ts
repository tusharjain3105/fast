// ---------------------------------------------------------------------------
// guards.ts — Routing guard types and redirect helper
// ---------------------------------------------------------------------------

export interface GuardContext<P = Record<string, string | string[]>> {
  pathname: string;
  query: Record<string, string>;
  params: P;
  // Request and Session will be fully typed in PRD-11 (SSR)
  request?: Request;
  // oxlint-disable-next-line typescript/no-explicit-any -- Request and Session will be fully typed in PRD-11 (SSR)
  session?: any;
}

export interface RedirectResult {
  _isRedirect: true;
  url: string;
}

export type GuardFn<P = Record<string, string | string[]>> = (
  ctx: GuardContext<P>,
) => Promise<undefined | RedirectResult>;

/**
 * Helper to return a redirect response from a guard function.
 * When a guard returns this, the router aborts the current navigation
 * and immediately navigates to the returned URL.
 */
export function redirect(url: string): RedirectResult {
  return {
    _isRedirect: true,
    url,
  };
}
