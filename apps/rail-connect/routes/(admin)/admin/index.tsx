import { compute, type PageProps, state } from "@fast/core";
import { live } from "@fast/core/client";

import { requireStaff } from "../../../server/admin/access.server";
import { type Dashboard, dashboardFor } from "../../../server/admin/dashboard.server";
import { cx } from "../../../ui/cx";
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
  // Server-rendered numbers first, then the stream keeps them current.
  const numbers = state<Dashboard>(data);
  const feed = live("/admin/live");
  feed.on("dashboard", (next) => (numbers.value = next as Dashboard));
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="font-display text-3xl font-bold">{data.zoneLabel}</h1>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <span
            className={compute(() =>
              cx("size-2 rounded-full", feed.connected.value ? "bg-cnf" : "bg-regret"),
            )}
          />
          <span data-testid="dashboard-live">
            {compute(() => (feed.connected.value ? "Live" : "Connecting"))}
          </span>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {STATS.map((stat) => (
          <Card className="grid gap-1 p-4" data-testid={stat.testid}>
            <span className="tabular font-display text-3xl font-bold">
              {compute(() => String(numbers.value[stat.key]))}
            </span>
            <span className="text-sm text-muted">{stat.label}</span>
          </Card>
        ))}
      </div>
    </div>
  );
}
