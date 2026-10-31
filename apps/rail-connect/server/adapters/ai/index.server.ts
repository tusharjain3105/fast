// The planner's judgement: ranking the engine's options and saying why, in plain words. It
// never adds an option (spec 8). v1 ships the rules planner; a Claude-backed planner needs an
// API key from the owner and is not built until it is supplied (no fakes).
import type { Itinerary } from "../../domain/planner/types";
import { rulesPlanner } from "./rules";

export type Preference = "fastest" | "cheapest" | "fewest-changes";

export interface Ranked {
  id: string;
  reason: string;
}

export interface Planner {
  rank(itineraries: readonly Itinerary[], prefs: { prefer: Preference }): Ranked[];
  explain(itinerary: Itinerary): string;
}

export function planner(): Planner {
  return rulesPlanner;
}
