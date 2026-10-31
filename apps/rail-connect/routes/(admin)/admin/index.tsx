import type { PageProps } from "@fast/core";

import { requireStaff } from "../../../server/admin/access.server";
import { type Dashboard, dashboardFor } from "../../../server/admin/dashboard.server";
import { Card } from "../../../ui/primitives";

export const title = "Dashboard";

export function loader(): Dashboard {
  return dashboardFor(requireStaff());
}

const STATS: { key: keyof Omit<Dashboard, "zoneLabel">; label: string; testid: string }[] = [
  { key: "bookingsToday", label: "Tickets sold today", testid: "stat-bookings" },
  { key: "unpaidHolds", label: "Seats held, unpaid", testid: "stat-holds" },
  { key: "waitlisted", label: "Passengers waitlisted", testid: "stat-waitlisted" },
  { key: "openDisputes", label: "Open disputes", testid: "stat-disputes" },
  { key: "runsToChart", label: "Charts due in 24 hours", testid: "stat-charts" },
];

export default function ConsoleHome({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="grid gap-5">
      <h1 className="font-display text-3xl font-bold">{data.zoneLabel}</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {STATS.map((stat) => (
          <Card className="grid gap-1 p-4" data-testid={stat.testid}>
            <span className="tabular font-display text-3xl font-bold">
              {String(data[stat.key])}
            </span>
            <span className="text-sm text-muted">{stat.label}</span>
          </Card>
        ))}
      </div>
    </div>
  );
}
