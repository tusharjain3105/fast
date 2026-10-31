import { type LoaderArgs, type PageProps, searchParam } from "@fast/core";

import { DISPUTE_CATEGORIES } from "../../../../configs/disputes.config";
import { requireStaff } from "../../../../server/admin/access.server";
import { type AdminDispute, listDisputes } from "../../../../server/admin/console.server";
import { Card, inputClass, Label } from "../../../../ui/primitives";
import { DisputeStatus } from "../../../../ui/rail/dispute-status";

export const title = "Disputes";

const FILTERS = ["open", "escalated", "resolved", "rejected", "closed", ""] as const;
const FILTER_LABELS: Record<(typeof FILTERS)[number], string> = {
  open: "Open",
  escalated: "Escalated",
  resolved: "Resolved",
  rejected: "Rejected",
  closed: "Closed",
  "": "All",
};

export function loader({ query }: LoaderArgs<"/admin/disputes">): { disputes: AdminDispute[] } {
  const status = FILTERS.includes(query.status as (typeof FILTERS)[number])
    ? (query.status as string)
    : "open";
  return { disputes: listDisputes(requireStaff(), status) };
}

export default function AdminDisputes({ data }: PageProps<typeof loader>): Node {
  const status = searchParam("status", {
    ...searchParam.oneOf(FILTERS),
    default: "open",
    reload: true,
  });
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Disputes</h1>
      <div className="grid gap-1 sm:max-w-xs">
        <Label for="f-status">Show</Label>
        <select id="f-status" className={inputClass} bind:value={status}>
          {FILTERS.map((value) => (
            <option value={value}>{FILTER_LABELS[value]}</option>
          ))}
        </select>
      </div>
      {data.disputes.length === 0 ? <p className="text-muted">No disputes here.</p> : null}
      <ul className="grid gap-2">
        {data.disputes.map((item) => (
          <li>
            <a
              data-testid="admin-dispute"
              href={`/admin/disputes/${item.id}`}
              className="grid gap-1 rounded-lg border border-line bg-surface px-4 py-3 hover:border-action sm:grid-cols-[1fr_auto] sm:items-center"
            >
              <span>
                <span className="font-semibold">
                  {DISPUTE_CATEGORIES[item.category as keyof typeof DISPUTE_CATEGORIES]}
                </span>{" "}
                <span className="text-sm text-muted">
                  PNR <span className="font-mono">{item.pnr}</span> · train{" "}
                  <span className="font-mono">{item.train}</span> {item.zone}
                </span>
              </span>
              <DisputeStatus status={item.status} viewer="staff" />
            </a>
          </li>
        ))}
      </ul>
      <Card className="p-3 text-sm text-muted">
        Disputes waiting on the console come first. No operator reply in 24 hours escalates a
        dispute to the admins.
      </Card>
    </div>
  );
}
