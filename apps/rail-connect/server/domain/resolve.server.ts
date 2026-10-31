import { type Station, stationByCode, suggestStations } from "../repo/stations.server";

/**
 * A station from what a search form sent: "NDLS · New Delhi" (the picker), "ndls" (a code
 * typed with JavaScript off) or a name ("new delhi"). A leading word is trusted as a code
 * only before the picker's separator: many names start with another station's code
 * ("st thomas mount" is not Surat, ST).
 */
export function resolveStation(input: string): Station | null {
  const text = input.trim();
  if (text === "") return null;
  const picked = /^([A-Za-z0-9-]+)\s*·/.exec(text)?.[1];
  if (picked !== undefined) return stationByCode(picked);
  return stationByCode(text) ?? suggestStations(text, 1)[0] ?? null;
}
