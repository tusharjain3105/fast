import type { ClassCode, QuotaCode, TrainType } from "../../../configs/rail.config";
import type { Availability } from "../inventory.server";

export interface Leg {
  train: string;
  name: string;
  type: TrainType;
  fromCode: string;
  toCode: string;
  fromSeq: number;
  toSeq: number;
  /** The day the train leaves its origin: the run this leg books on. */
  runDate: string;
  /** The day the passenger boards, for booking (the search date of this leg). */
  boardDate: string;
  departs: number;
  arrives: number;
  distanceKm: number;
  cls: ClassCode;
  quota: QuotaCode;
  seats: Availability;
  /** Per passenger, paise. */
  fare: number;
}

export type Risk =
  | "tight-connection"
  | "waitlisted-leg"
  | "rac-leg"
  | "overnight-wait"
  | "road-transfer";

export interface Transfer {
  fromCode: string;
  toCode: string;
  km: number;
  minutes: number;
}

export interface Itinerary {
  id: string;
  kind: "direct" | "split" | "connection" | "transfer";
  legs: Leg[];
  transfer?: Transfer;
  departs: number;
  arrives: number;
  durationMin: number;
  /** Per passenger, paise: the legs' fares added up. */
  fare: number;
  risks: Risk[];
}

export function risksOf(legs: readonly Leg[]): Risk[] {
  const risks: Risk[] = [];
  if (legs.some((leg) => leg.seats.kind === "WL")) risks.push("waitlisted-leg");
  if (legs.some((leg) => leg.seats.kind === "RAC")) risks.push("rac-leg");
  return risks;
}

export function itinerary(
  kind: Itinerary["kind"],
  legs: Leg[],
  extra: Partial<Itinerary> = {},
): Itinerary {
  const first = legs[0];
  const last = legs.at(-1);
  const departs = first?.departs ?? 0;
  const arrives = last?.arrives ?? 0;
  return {
    id: `${kind}:${legs.map((leg) => `${leg.train}@${leg.fromCode}-${leg.toCode}/${leg.runDate}`).join("+")}`,
    kind,
    legs,
    departs,
    arrives,
    durationMin: Math.round((arrives - departs) / 60_000),
    fare: legs.reduce((sum, leg) => sum + leg.fare, 0),
    risks: [...risksOf(legs), ...(extra.risks ?? [])],
    ...(extra.transfer === undefined ? {} : { transfer: extra.transfer }),
  };
}
