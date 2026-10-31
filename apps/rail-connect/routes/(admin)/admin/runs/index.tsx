import { compute, For, type LoaderArgs, type PageProps, searchParam, state } from "@fast/core";

import { requireStaff } from "../../../../server/admin/access.server";
import { type AdminRun, chartNow, listRuns } from "../../../../server/admin/console.server";
import { parseDay, todayInIndia } from "../../../../server/domain/dates";
import { Card, inputClass, Label } from "../../../../ui/primitives";
import { Button } from "../../../../ui/primitives/button";
import { expectedLabel } from "../../../../ui/rail/live-line";

export const title = "Runs";

export function loader({ query }: LoaderArgs<"/admin/runs">): { runs: AdminRun[]; date: string } {
  const date =
    query.date !== undefined && parseDay(query.date) !== null ? query.date : todayInIndia();
  return { runs: listRuns(requireStaff(), date), date };
}

function RunRow({ run }: { run: AdminRun }): Node {
  const status = state(run.status);
  const busy = state(false);
  async function chart(): Promise<void> {
    busy.value = true;
    status.value = (await chartNow(run.id)).status;
    busy.value = false;
  }
  return (
    <Card className="grid gap-2 p-4" data-testid={`run-${run.train}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span>
          <span className="font-mono text-muted">{run.train}</span>{" "}
          <span className="font-semibold">{run.trainName}</span>
        </span>
        <span className="text-sm text-muted">Leaves {expectedLabel(run.departsAt)}</span>
        <span className="font-semibold">
          {compute(() => (status.value === "charted" ? "Charted" : "Scheduled"))}
        </span>
      </div>
      <p className="tabular font-mono text-xs text-muted">
        {run.sold
          .map((row) => `${row.cls}: ${row.cnf} CNF ${row.rac} RAC ${row.wl} WL`)
          .join("   ") || "No tickets yet"}
      </p>
      {run.chartable ? (
        <Button
          variant="secondary"
          size="sm"
          className="w-fit"
          disabled={compute(() => busy.value || status.value !== "scheduled")}
          onClick={() => void chart()}
        >
          Prepare chart now
        </Button>
      ) : null}
    </Card>
  ) as Node;
}

export default function AdminRuns({ data }: PageProps<typeof loader>): Node {
  const date = searchParam("date", { default: data.date, reload: true });
  return (
    <div className="grid gap-4">
      <h1 className="font-display text-3xl font-bold">Runs</h1>
      <div className="grid gap-1 sm:max-w-xs">
        <Label for="run-date">Date the train leaves its origin</Label>
        <input id="run-date" type="date" className={inputClass} bind:value={date} />
      </div>
      {data.runs.length === 0 ? (
        <p className="text-muted">No runs with bookings on this date.</p>
      ) : null}
      <For each={data.runs}>{(run: AdminRun) => <RunRow key={String(run.id)} run={run} />}</For>
    </div>
  );
}
