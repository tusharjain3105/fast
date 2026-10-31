// Where running status comes from. v1: the simulator (no official API exists); a provider
// that publishes real positions would be another implementation behind this function.
import { type RunningStatus, simulate } from "../../domain/running";
import { trainByNumber } from "../../repo/trains.server";

export function runningStatus(train: string, date: string, now: number): RunningStatus | null {
  const found = trainByNumber(train);
  if (found === null) return null;
  return simulate({ train: found.number, type: found.type, date, stops: found.stops, now });
}
