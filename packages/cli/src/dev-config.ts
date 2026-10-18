/**
 * On unless fast.config.ts sets `dev: { warnSharedState: false }`. Silences the
 * dev warning for an ignored server write (PRD-117), and under the
 * constantState off switch the shared-state warning (PRD-116).
 */
export function sharedStateWarningEnabled(config: Record<string, unknown> | undefined): boolean {
  const dev = config?.dev;
  if (typeof dev !== "object" || dev === null) return true;
  return !Object.is((dev as Record<string, unknown>).warnSharedState, false);
}

/**
 * PRD-117: state() and store() are constants on the server unless
 * fast.config.ts sets `server: { constantState: false }`.
 */
export function constantStateEnabled(config: Record<string, unknown> | undefined): boolean {
  const server = config?.server;
  if (typeof server !== "object" || server === null) return true;
  const value = (server as Record<string, unknown>).constantState;
  if (value === undefined) return true;
  if (typeof value !== "boolean") {
    throw new Error(
      `fast.config.ts server.constantState must be true or false, not ${String(value)}.`,
    );
  }
  return value;
}

/**
 * PRD-122: on unless fast.config.ts sets `dev: { fastUpdateNotice: false }`.
 * Says when Fast's own server code changed under a running `fast dev`.
 */
export function fastUpdateNoticeEnabled(config: Record<string, unknown> | undefined): boolean {
  const dev = config?.dev;
  if (typeof dev !== "object" || dev === null) return true;
  return !Object.is((dev as Record<string, unknown>).fastUpdateNotice, false);
}
