import { error, type LoaderArgs, type PageProps, Show } from "@fast/core";

import { type ClassCode, type QuotaCode, railConfig } from "../../../../configs/rail.config";
import { currentUser } from "../../../../server/auth/session.server";
import { holdBooking } from "../../../../server/booking.server";
import { addDays, todayInIndia, validateJourneyDate } from "../../../../server/domain/dates";
import { fareFor } from "../../../../server/domain/fares";
import type { Availability } from "../../../../server/domain/inventory.server";
import { searchWithSeats } from "../../../../server/domain/search.server";
import { bookingWindow } from "../../../../server/domain/tatkal";
import {
  dayLabel,
  formatDate,
  formatDuration,
  formatMinutes,
  formatRupees,
} from "../../../../ui/format";
import { Card } from "../../../../ui/primitives";
import { statusLabel } from "../../../../ui/rail/availability-strip";
import { ClassChip } from "../../../../ui/rail/class-chip";
import { type PassengerDetails, PassengerForm } from "../../../../ui/rail/passenger-form";

export const title = "Book";

const CLASSES = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"];
const QUOTAS = ["GN", "TQ", "PT", "LD", "SS"];

interface BookData {
  train: string;
  trainName: string;
  date: string;
  from: string;
  to: string;
  cls: ClassCode;
  quota: QuotaCode;
  depMin: number;
  arrMin: number;
  arrivalDay: string;
  durationMin: number;
  status: Availability;
  /** Per passenger, paise: the server prices the booking again when it holds seats. */
  farePerPassenger: number;
  maxPassengers: number;
  travellerName: string;
  tatkalOpensAt: string | null;
}

export function loader({ params, query }: LoaderArgs<"/book/[train]">): BookData {
  const date = query.date ?? "";
  const cls = (CLASSES.includes(query.cls ?? "") ? query.cls : "") as ClassCode;
  const quota = (QUOTAS.includes(query.quota ?? "") ? query.quota : "GN") as QuotaCode;
  if (!validateJourneyDate(date, todayInIndia()).ok || (cls as string) === "")
    throw error(404, "No such journey");
  const option = searchWithSeats(query.from ?? "", query.to ?? "", date, quota).find(
    (o) => o.number === params.train,
  );
  const seat = option?.seats.find((s) => s.cls === cls);
  if (option === undefined || seat === undefined)
    throw error(404, "This train does not run on that date");
  const tatkal = quota === "TQ" || quota === "PT";
  const window = bookingWindow({
    quota,
    cls,
    originDate: addDays(date, 1 - option.dep.day),
    now: new Date(),
  });
  return {
    train: option.number,
    trainName: option.name,
    date,
    from: query.from ?? "",
    to: query.to ?? "",
    cls,
    quota,
    depMin: option.dep.min,
    arrMin: option.arr.min,
    arrivalDay: dayLabel(option.arr.day - option.dep.day + 1),
    durationMin: option.durationMin,
    status: seat.status,
    farePerPassenger: fareFor({
      distanceKm: option.distanceKm,
      cls,
      quota,
      trainType: option.type,
      passengers: 1,
    }).perPassenger,
    maxPassengers: tatkal ? railConfig.tatkal.maxPassengers : railConfig.maxPassengers,
    travellerName: currentUser()?.name ?? "",
    tatkalOpensAt: window.open ? null : window.opensAt,
  };
}

export default function Book({ data }: PageProps<typeof loader>): Node {
  async function submit(passengers: PassengerDetails[]): Promise<string> {
    const { intent } = await holdBooking({
      train: data.train,
      date: data.date,
      from: data.from,
      to: data.to,
      cls: data.cls,
      quota: data.quota,
      passengers,
    });
    return `/gateway/${intent}`;
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
      <section className="grid gap-4">
        <div className="grid gap-1">
          <h1 className="font-display text-3xl font-bold">
            <span className="font-mono text-2xl text-muted">{data.train}</span> {data.trainName}
          </h1>
          <p className="text-muted">
            {data.from} {formatMinutes(data.depMin)} to {data.to} {formatMinutes(data.arrMin)}
            {data.arrivalDay === "" ? "" : ` (${data.arrivalDay})`},{" "}
            {formatDuration(data.durationMin)}, {formatDate(data.date)}
          </p>
        </div>

        <Show when={data.tatkalOpensAt !== null}>
          <p role="alert" className="rounded-lg border border-rac/40 bg-rac/10 px-4 py-3 text-sm">
            Tatkal for this train opens at {data.tatkalOpensAt?.slice(11, 16)} IST on{" "}
            {data.tatkalOpensAt?.slice(0, 10)}.
          </p>
        </Show>

        <PassengerForm
          draftKey={`/book/${data.train}?date=${data.date}&from=${data.from}&to=${data.to}&cls=${data.cls}&quota=${data.quota}`}
          travellerName={data.travellerName}
          maxPassengers={data.maxPassengers}
          farePerPassenger={data.farePerPassenger}
          blocked={data.tatkalOpensAt}
          submit={submit}
        />
      </section>

      <aside>
        <Card className="grid gap-3 p-4">
          <div className="flex items-center justify-between">
            <ClassChip cls={data.cls} />
            <span className="text-sm text-muted">
              {data.quota === "GN" ? "General quota" : `${data.quota} quota`}
            </span>
          </div>
          <p className="text-sm">
            Now: <span className="font-semibold">{statusLabel(data.status)}</span>
          </p>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt className="text-muted">Fare per passenger</dt>
            <dd className="tabular text-right">{formatRupees(data.farePerPassenger)}</dd>
          </dl>
          <p className="text-xs text-muted">Seats are held for 10 minutes while you pay.</p>
        </Card>
      </aside>
    </div>
  );
}
