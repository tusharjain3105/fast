// PRD-133: fast.config.ts `routes.ariaCurrent`. The server and the client entry must agree,
// or hydration would find an attribute the client never renders.

/** On unless fast.config.ts sets `routes: { ariaCurrent: false }`. */
export function ariaCurrentEnabled(config: Record<string, unknown> | undefined): boolean {
  const routes = config?.routes;
  if (typeof routes !== "object" || routes === null) return true;
  return !Object.is((routes as Record<string, unknown>).ariaCurrent, false);
}

/** The client entry lines that turn marking off; none when it is on, the default. */
export function ariaCurrentStatements(config: Record<string, unknown> | undefined): string[] {
  if (ariaCurrentEnabled(config)) return [];
  return [`import { setAriaCurrent } from "@fast/core/client";`, `setAriaCurrent(false);`];
}
