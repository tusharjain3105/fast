/** On unless fast.config.ts sets `dev: { warnSharedState: false }` (PRD-116). */
export function sharedStateWarningEnabled(config: Record<string, unknown> | undefined): boolean {
  const dev = config?.dev;
  if (typeof dev !== "object" || dev === null) return true;
  return !Object.is((dev as Record<string, unknown>).warnSharedState, false);
}
