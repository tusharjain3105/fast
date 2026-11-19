import { error, For, type LoaderArgs, type PageProps } from "@fast/core";

import { type ClassCode, type QuotaCode, railConfig } from "../../../../configs/rail.config";
import { currentUser } from "../../../../server/auth/session.server";
import { holdTrip } from "../../../../server/booking.server";
import { addDays } from "../../../../server/domain/dates";
import { legOf, trainCache } from "../../../../server/domain/planner/legs.server";
import { checkTrip } from "../../../../server/domain/planner/trip-check.server";
import { decodeLegs } from "../../../../server/domain/planner/trip-link";
import type { Leg } from "../../../../server/domain/planner/types";
import { formatRupees } from "../../../../ui/format";
import { Card } from "../../../../ui/primitives";
import { statusLabel } from "../../../../ui/rail/availability-strip";
import { expectedLabel } from "../../../../ui/rail/live-line";
import { type PassengerDetails, PassengerForm } from "../../../../ui/rail/passenger-form";

export const title = "Book a trip";

const CLASSES = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"];

interface TripData {
  legs: Leg[];
  cls: ClassCode;
  quota: QuotaCode;
  farePerPassenger: number;
  travellerName: string;
}

export function loader({ query }: LoaderArgs<"/trip/book">): TripData {
  const refs = decodeLegs(query.legs ?? "");
  const cls = (CLASSES.includes(query.cls ?? "") ? query.cls : "3A") as ClassCode;
  const quota: QuotaCode = "GN";
  if (refs === null) throw error(404, "No such trip");
  // The same checks the hold makes: a trip that cannot be booked is not offered a form.
  const checked = checkTrip(refs, quota, Date.now());
  if (!checked.ok) throw error(404, checked.reason);
  const train = trainCache();
  const legs = checked.legs.map(({ ref, option }) => {
    const found = train(ref.train);
    if (found === null) return null;
    return legOf(
      found,
      option.fromSeq,
      option.toSeq,
      addDays(ref.date, 1 - option.dep.day),
      cls,
      quota,
    );
  });
  if (legs.some((leg) => leg === null))
    throw error(404, "This trip is no longer possible. Plan again.");
  const valid = legs as Leg[];
  return {
    legs: valid,
    cls,
    quota,
    farePerPassenger: valid.reduce((sum, leg) => sum + leg.fare, 0),
    travellerName: currentUser()?.name ?? "",
  };
}

export default function BookTrip({ data }: PageProps<typeof loader>): Node {
  async function submit(passengers: PassengerDetails[]): Promise<string> {
    const { intent } = await holdTrip({
      legs: data.legs.map((leg) => ({
        train: leg.train,
        date: leg.boardDate,
        from: leg.fromCode,
        to: leg.toCode,
      })),
      cls: data.cls,
      quota: data.quota,
      passengers,
    });
    return `/gateway/${intent}`;
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
      <section className="grid gap-4">
        <h1 className="font-display text-3xl font-bold">Book this trip</h1>
        <PassengerForm
          travellerName={data.travellerName}
          maxPassengers={railConfig.maxPassengers}
          farePerPassenger={data.farePerPassenger}
          blocked={null}
          submit={submit}
        />
      </section>
      <aside>
        <Card className="grid gap-3 p-4 text-sm">
          <h2 className="font-display text-lg font-semibold">
            {data.legs.length} tickets, one payment
          </h2>
          <ol className="grid gap-2">
            <For each={data.legs}>
              {(leg: Leg) => (
                <li key={`${leg.train}-${leg.fromCode}`} className="grid gap-0.5">
                  <span>
                    <span className="font-mono text-muted">{leg.train}</span>{" "}
                    <span className="font-display font-semibold">
                      {leg.fromCode} {expectedLabel(leg.departs)} → {leg.toCode}{" "}
                      {expectedLabel(leg.arrives)}
                    </span>
                  </span>
                  <span className="text-muted">
                    {leg.cls} {statusLabel(leg.seats)} · {formatRupees(leg.fare)}
                  </span>
                </li>
              )}
            </For>
          </ol>
          <p className="text-xs text-muted">
            All legs are held together for 10 minutes; if one cannot be held, none are.
          </p>
        </Card>
      </aside>
    </div>
  );
}
