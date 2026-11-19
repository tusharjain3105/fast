import type { PageProps } from "@fast/core";

import { DISPUTE_CATEGORIES } from "../../../../configs/disputes.config";
import { currentUser } from "../../../../server/auth/session.server";
import { disputesOf, type DisputeSummary } from "../../../../server/disputes.server";
import { Card } from "../../../../ui/primitives";
import { DisputeStatus } from "../../../../ui/rail/dispute-status";

export const title = "My disputes";

export function loader(): { disputes: DisputeSummary[] } {
  const user = currentUser();
  return { disputes: user === null ? [] : disputesOf(user.id) };
}

export default function Disputes({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">My disputes</h1>
      {data.disputes.length === 0 ? (
        <Card className="p-6 text-center text-muted">
          No disputes. To raise one, open the booking it is about.
        </Card>
      ) : (
        <ul className="grid gap-2">
          {data.disputes.map((item) => (
            <li>
              <a
                data-testid="dispute-row"
                href={`/disputes/${item.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-4 py-3 hover:border-action"
              >
                <span>
                  <span className="font-semibold">
                    {DISPUTE_CATEGORIES[item.category as keyof typeof DISPUTE_CATEGORIES]}
                  </span>{" "}
                  <span className="text-sm text-muted">
                    PNR <span className="font-mono">{item.pnr}</span>
                  </span>
                </span>
                <DisputeStatus status={item.status} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
