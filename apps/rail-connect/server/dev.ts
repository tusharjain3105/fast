/**
 * Development endpoints (the outbox reader, fill-run) answer only when RAIL_DEV_TOOLS=1:
 * `fast dev` sets no NODE_ENV, so "not production" would also be true of a careless deploy.
 */
export function devToolsEnabled(): boolean {
  return process.env.RAIL_DEV_TOOLS === "1" && process.env.NODE_ENV !== "production";
}
