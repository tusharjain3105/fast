import { cache } from "../../cache.server";

const PLAN_TTL_SECONDS = 60;

/**
 * A plan worked out at most once a minute per journey: the connection search is the costliest
 * thing the public site does, and identical asks arriving together share one run.
 */
export function cachedPlan<T>(key: string, work: () => Promise<T>): Promise<T> {
  return cache.remember(`plan:${key}`, PLAN_TTL_SECONDS, work);
}
