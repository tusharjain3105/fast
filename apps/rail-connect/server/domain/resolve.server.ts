import { type Station, stationByCode, suggestStations } from "../repo/stations.server";

/**
 * A station from what a search form sent: "NDLS · New Delhi" (the picker), "ndls" (typed
 * with JavaScript off) or a name ("new delhi"), in that order of trust.
 */
export function resolveStation(input: string): Station | null {
  const text = input.trim();
  if (text === "") return null;
  const leading = /^[A-Za-z0-9-]+/.exec(text)?.[0] ?? "";
  return stationByCode(leading) ?? stationByCode(text) ?? suggestStations(text, 1)[0] ?? null;
}
