/**
 * Development endpoints (the outbox reader, fill-run) answer only when RAIL_DEV_TOOLS=1:
 * `fast dev` sets no NODE_ENV, so "not production" would also be true of a careless deploy.
 * Under production they need a second variable as well, which only the production e2e sets.
 */
export function devToolsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.RAIL_DEV_TOOLS !== "1") return false;
  return env.NODE_ENV !== "production" || env.RAIL_DEV_TOOLS_IN_PRODUCTION === "1";
}
