import type { PageProps } from "@fast/core";

import { requireAdmin } from "../../../server/admin/access.server";
import { outbox, type OutboxRow } from "../../../server/admin/manage.server";
import { formatInstant } from "../../../ui/format";
import { Card } from "../../../ui/primitives";

export const title = "Outbox";

export function loader(): { rows: OutboxRow[] } {
  requireAdmin();
  return { rows: outbox() };
}

export default function Outbox({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Outbox</h1>
      <p className="text-muted">
        Every SMS and email the app sent, newest first. This build has no SMS or email provider:
        messages stop here.
      </p>
      {data.rows.length === 0 ? <p className="text-muted">Nothing sent yet.</p> : null}
      <ul className="grid gap-2">
        {data.rows.map((row) => (
          <li>
            <Card className="grid gap-1 p-3 text-sm" data-testid="outbox-row">
              <div className="flex flex-wrap justify-between gap-2 text-muted">
                <span>
                  <span className="font-semibold uppercase text-ink">{row.channel}</span> to{" "}
                  <span className="font-mono">{row.recipient}</span>
                </span>
                <span>{formatInstant(row.createdAt)}</span>
              </div>
              {row.subject === null ? null : <span className="font-semibold">{row.subject}</span>}
              <p className="whitespace-pre-wrap">{row.body}</p>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
