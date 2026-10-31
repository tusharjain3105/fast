import type { PageProps } from "@fast/core";

import { currentUser } from "../../../../server/auth/session.server";
import { type BookingSummary, bookingsOf } from "../../../../server/booking.server";
import { formatDate } from "../../../../ui/format";
import { Card } from "../../../../ui/primitives";

export const title = "My bookings";

export function loader(): { bookings: BookingSummary[] } {
  const user = currentUser();
  return { bookings: user === null ? [] : bookingsOf(user.id) };
}

export default function Bookings({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">My bookings</h1>
      {data.bookings.length === 0 ? (
        <Card className="p-6 text-center text-muted">
          No bookings yet. Search for a train to book one.
        </Card>
      ) : (
        <ul className="grid gap-2">
          {data.bookings.map((item) => (
            <li>
              <a
                data-testid="booking-row"
                href={`/bookings/${item.pnr}`}
                className="grid grid-cols-[1fr_auto] gap-1 rounded-lg border border-line bg-surface px-4 py-3 hover:border-action"
              >
                <span className="font-display text-lg font-semibold">
                  {item.fromCode} → {item.toCode}{" "}
                  <span className="font-body text-sm font-normal text-muted">
                    <span className="font-mono">{item.train}</span> {item.trainName}
                  </span>
                </span>
                <span className="text-sm font-semibold">{item.status}</span>
                <span className="text-sm text-muted">
                  {formatDate(item.journeyDate)} · {item.cls} · PNR{" "}
                  <span className="font-mono">{item.pnr}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
