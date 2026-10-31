import { type LoaderArgs, type PageProps, searchParam } from "@fast/core";

import { requireStaff } from "../../../../server/admin/access.server";
import { type AdminBooking, listBookings } from "../../../../server/admin/console.server";
import { formatDate } from "../../../../ui/format";
import { Card, inputClass, Label } from "../../../../ui/primitives";

export const title = "Bookings";

const STATUSES = [
  "",
  "CONFIRMED",
  "RAC",
  "WAITLISTED",
  "HELD",
  "PAYING",
  "CANCELLED",
  "LAPSED",
  "FAILED",
] as const;

export function loader({ query }: LoaderArgs<"/admin/bookings">): {
  rows: AdminBooking[];
  more: boolean;
  page: number;
} {
  // Whole pages only: a fraction or a huge number would reach SQLite's OFFSET as a non-integer.
  const asked = Math.floor(Number(query.page));
  const page = Number.isSafeInteger(asked) && asked >= 1 && asked <= 10_000 ? asked : 1;
  return {
    ...listBookings(requireStaff(), {
      status: query.status,
      train: query.train,
      date: query.date,
      page,
    }),
    page,
  };
}

export default function AdminBookings({ data }: PageProps<typeof loader>): Node {
  // Filters live in the URL: shareable, and a change re-runs the loader.
  const status = searchParam("status", {
    ...searchParam.oneOf(STATUSES),
    default: "",
    reload: true,
  });
  const train = searchParam("train", { default: "", reload: true });
  const page = searchParam("page", {
    ...searchParam.int,
    default: 1,
    reload: true,
    history: "push",
  });
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Bookings</h1>
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <div className="grid gap-1">
          <Label for="f-status">Status</Label>
          <select id="f-status" className={inputClass} bind:value={status}>
            {STATUSES.map((value) => (
              <option value={value}>{value === "" ? "Any" : value}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <Label for="f-train">Train</Label>
          <input id="f-train" inputmode="numeric" className={inputClass} bind:value={train} />
        </div>
      </div>
      {data.rows.length === 0 ? (
        <p className="text-muted">No bookings match these filters.</p>
      ) : null}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="bg-sunken text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-3 py-2">PNR</th>
              <th className="px-3 py-2">Train</th>
              <th className="px-3 py-2">Journey</th>
              <th className="px-3 py-2">Class</th>
              <th className="px-3 py-2">Pax</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.rows.map((row) => (
              <tr data-testid="admin-booking">
                <td className="tabular px-3 py-2 font-mono">{row.pnr}</td>
                <td className="px-3 py-2">
                  <span className="font-mono">{row.train}</span>{" "}
                  <span className="text-muted">{row.zone}</span>
                </td>
                <td className="px-3 py-2">
                  {row.fromCode} → {row.toCode}, {formatDate(row.journeyDate)}
                </td>
                <td className="px-3 py-2">{row.cls}</td>
                <td className="tabular px-3 py-2">{String(row.passengers)}</td>
                <td className="px-3 py-2 font-semibold">{row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="flex gap-2">
        <a
          href={page.href(Math.max(1, data.page - 1))}
          className="rounded border border-line px-3 py-1 text-sm"
          aria-disabled={data.page === 1 ? "true" : undefined}
        >
          Previous
        </a>
        <a
          href={page.href(data.page + 1)}
          className="rounded border border-line px-3 py-1 text-sm"
          aria-disabled={data.more ? undefined : "true"}
        >
          Next
        </a>
      </div>
    </div>
  );
}
