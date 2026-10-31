import { error, type LoaderArgs, type PageProps } from "@fast/core";
import { route } from "@fast/core/server";
import { z } from "zod";

import { limits } from "../../../configs/limits.config";
import { publicPnr, type PublicPnr } from "../../../server/domain/pnr.server";
import { clientAddress, hit, limitMessage } from "../../../server/limits.server";
import { cx } from "../../../ui/cx";
import { formatDate } from "../../../ui/format";
import { Card } from "../../../ui/primitives";
import { ClassChip } from "../../../ui/rail/class-chip";

/** Rate limited per client address: PNRs are 10 digits, so they must not be cheap to sweep. */
function lookup(pnr: string, request: Request): PublicPnr {
  // Per address even when signed in: the lookup is public, and sweeping is what it guards.
  const result = hit(`pnr:addr:${clientAddress(request)}`, limits.pnr);
  if (!result.allowed) throw error(429, limitMessage(result.retryAfter));
  const view = publicPnr(pnr);
  if (view === null) throw error(404, "No such PNR");
  return view;
}

const PublicPnrJson = z.object({
  pnr: z.string(),
  train: z.string(),
  trainName: z.string(),
  journeyDate: z.string(),
  from: z.string(),
  to: z.string(),
  cls: z.string(),
  quota: z.string(),
  status: z.string(),
  chart: z.string(),
  passengers: z.array(
    z.object({ number: z.number(), bookingStatus: z.string(), currentStatus: z.string() }),
  ),
});

// Export-based routing: one URL, HTML for a browser, JSON for an API client. The response
// schema is the list of fields that may leave the server.
export const GET = route(
  { params: z.object({ pnr: z.string().regex(/^\d{10}$/) }), response: PublicPnrJson },
  ({ params, request }) => lookup(params.pnr, request),
);

export function loader({ params, request }: LoaderArgs<"/pnr/[pnr]">): PublicPnr {
  if (!/^\d{10}$/.test(params.pnr)) throw error(404, "No such PNR");
  return lookup(params.pnr, request);
}

export function title(_params: unknown, { data }: { data: PublicPnr }): string {
  return `PNR ${data.pnr}`;
}

function tone(status: string): string {
  if (status.startsWith("CNF")) return "text-cnf";
  if (status.startsWith("RAC")) return "text-rac";
  if (status.startsWith("WL")) return "text-wl";
  return "text-regret";
}

export default function PnrStatus({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <div className="grid gap-1">
        <p className="font-mono text-sm text-muted">PNR {data.pnr}</p>
        <h1 className="font-display text-3xl font-bold">
          {data.from} <span className="text-muted">→</span> {data.to}
        </h1>
        <p className="text-muted">
          <span className="font-mono">{data.train}</span> {data.trainName},{" "}
          {formatDate(data.journeyDate)}
        </p>
      </div>
      <Card className="grid gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ClassChip cls={data.cls as "3A"} />
          <span className="text-sm font-semibold">{data.chart}</span>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-muted">
              <th className="py-1 font-semibold">Passenger</th>
              <th className="py-1 font-semibold">Booking status</th>
              <th className="py-1 font-semibold">Current status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.passengers.map((passenger) => (
              <tr data-testid="pnr-passenger">
                <td className="py-2">Passenger {passenger.number}</td>
                <td className="tabular py-2 font-mono">{passenger.bookingStatus}</td>
                <td
                  className={cx(
                    "tabular py-2 font-mono font-semibold",
                    tone(passenger.currentStatus),
                  )}
                >
                  {passenger.currentStatus}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="text-xs text-muted">
        Statuses only. The passenger who booked sees names and fares under My bookings.
      </p>
    </div>
  );
}
