import { compute, error, For, type LoaderArgs, type PageProps, query } from "@fast/core";

import { booking } from "../../../../flows/booking.flow";
import { currentUser } from "../../../../server/auth/session.server";
import { myTrip, type TripLegSummary, tripFor } from "../../../../server/booking.server";
import { formatDate } from "../../../../ui/format";
import { Card } from "../../../../ui/primitives";

export const title = "Your trip";

export function loader({ params }: LoaderArgs<"/trips/[tripId]">): {
  tripId: string;
  legs: TripLegSummary[];
} {
  const user = currentUser();
  const legs = user === null ? null : tripFor(params.tripId, user.id);
  if (legs === null) throw error(404, "No such trip");
  return { tripId: params.tripId, legs };
}

export default function Trip({ data }: PageProps<typeof loader>): Node {
  // Every leg moves together on one payment, so following the first leg's run is enough.
  const run = booking.use({ pnr: data.legs[0]?.pnr ?? "" });
  const fresh = query(
    async () => {
      void run.rev;
      return myTrip(data.tripId);
    },
    { key: `trip-${data.tripId}` },
  );
  const legs = compute(() => fresh.data.value ?? data.legs);

  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Your trip</h1>
      <ol className="grid gap-3">
        <For each={legs}>
          {(leg: TripLegSummary) => (
            <li key={`${leg.pnr}-${leg.status}`} data-testid="trip-leg">
              <Card className="grid gap-1 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <a
                    href={`/bookings/${leg.pnr}`}
                    className="font-display text-lg font-semibold hover:underline"
                  >
                    {leg.fromCode} → {leg.toCode}
                  </a>
                  <span className="font-semibold">{leg.status}</span>
                </div>
                <p className="text-sm text-muted">
                  <span className="font-mono">{leg.train}</span> {leg.trainName},{" "}
                  {formatDate(leg.journeyDate)}, {leg.cls} · PNR{" "}
                  <span className="font-mono">{leg.pnr}</span>
                </p>
                <p className="tabular font-mono text-sm">
                  {leg.passengers
                    .map((passenger) => `${passenger.seq}: ${passenger.currentStatus}`)
                    .join("  ")}
                </p>
              </Card>
            </li>
          )}
        </For>
      </ol>
    </div>
  );
}
