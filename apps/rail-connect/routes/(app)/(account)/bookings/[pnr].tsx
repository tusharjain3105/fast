import { compute, error, For, type LoaderArgs, type PageProps, query, Show } from "@fast/core";

import { booking } from "../../../../flows/booking.flow";
import { currentUser } from "../../../../server/auth/session.server";
import {
  type BookingDetails,
  bookingFor,
  myBooking,
  type PassengerRow,
} from "../../../../server/booking.server";
import { cx } from "../../../../ui/cx";
import { formatDate, formatRupees } from "../../../../ui/format";
import { Card } from "../../../../ui/primitives";
import { ClassChip } from "../../../../ui/rail/class-chip";

export function loader({ params }: LoaderArgs<"/bookings/[pnr]">): BookingDetails {
  const user = currentUser();
  const details = user === null ? null : bookingFor(params.pnr, user.id);
  if (details === null) throw error(404, "No such booking");
  return details;
}

export function title(_params: unknown, { data }: { data: BookingDetails }): string {
  return `PNR ${data.pnr}`;
}

const STATUS_TONE: Record<string, string> = {
  CONFIRMED: "text-cnf",
  RAC: "text-rac",
  WAITLISTED: "text-wl",
  HELD: "text-muted",
  PAYING: "text-muted",
  LAPSED: "text-regret",
  FAILED: "text-wl",
  ABANDONED: "text-regret",
};

function tone(passengerStatus: string): string {
  if (passengerStatus.startsWith("CNF")) return "text-cnf";
  if (passengerStatus.startsWith("RAC")) return "text-rac";
  return "text-wl";
}

export default function BookingPage({ data }: PageProps<typeof loader>): Node {
  // The run streams its steps; each step re-reads the booking's rows (statuses live in tables).
  const run = booking.use({ pnr: data.pnr });
  const fresh = query(
    async () => {
      void run.rev;
      return myBooking(data.pnr);
    },
    { key: `booking-${data.pnr}` },
  );
  const details = compute(() => fresh.data.value ?? data);

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_20rem] lg:items-start">
      <section className="grid gap-4">
        <div className="grid gap-1">
          <p className="font-mono text-sm text-muted">PNR {data.pnr}</p>
          <h1 className="font-display text-3xl font-bold">
            {data.fromCode} <span className="text-muted">→</span> {data.toCode}
          </h1>
          <p className="text-muted">
            <span className="font-mono">{data.train}</span> {data.trainName},{" "}
            {formatDate(data.journeyDate)}
          </p>
        </div>

        <Card className="grid gap-3 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span
              data-testid="booking-status"
              aria-live="polite"
              className={compute(() =>
                cx("font-display text-2xl font-bold", STATUS_TONE[details.value.status] ?? ""),
              )}
            >
              {compute(() => details.value.status)}
            </span>
            <Show
              when={compute(
                () => details.value.status === "PAYING" && details.value.intent !== null,
              )}
            >
              <a
                href={compute(() => `/gateway/${details.value.intent ?? ""}`)}
                className="text-sm font-semibold underline"
              >
                Complete payment
              </a>
            </Show>
          </div>
          <ul className="divide-y divide-line">
            <For each={compute(() => details.value.passengers)}>
              {(passenger: PassengerRow) => (
                <li
                  key={String(passenger.seq)}
                  data-testid="passenger"
                  className="grid grid-cols-[1fr_auto] gap-2 py-2"
                >
                  <span>
                    {passenger.name}{" "}
                    <span className="text-sm text-muted">
                      {passenger.age} {passenger.gender}
                    </span>
                  </span>
                  <span
                    className={cx(
                      "tabular font-mono text-sm font-semibold",
                      tone(passenger.currentStatus),
                    )}
                  >
                    {passenger.currentStatus}
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Card>
      </section>
      <aside>
        <Card className="grid gap-2 p-4 text-sm">
          <div className="flex items-center justify-between">
            <ClassChip cls={data.cls as "3A"} />
            <span className="text-muted">{data.quota} quota</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">Total fare</span>
            <span className="tabular font-semibold">{formatRupees(data.fare)}</span>
          </div>
        </Card>
      </aside>
    </div>
  );
}
