import { error, type LoaderArgs, type PageProps } from "@fast/core";

import { type TrainWithStops, trainByNumber } from "../../../../server/repo/trains.server";
import { formatDuration } from "../../../../ui/format";
import { Card } from "../../../../ui/primitives";
import { ClassChip } from "../../../../ui/rail/class-chip";
import { RouteTimeline } from "../../../../ui/rail/route-timeline";

// Thousands of trains and schedules that rarely change: render on first visit, keep a day.
export const renderMode = "isr";
export const revalidate = 86_400;

export function loader({ params }: LoaderArgs<"/trains/[number]">): TrainWithStops {
  const train = trainByNumber(params.number);
  if (train === null) throw error(404, "No such train");
  return train;
}

export function title(_params: unknown, { data }: { data: TrainWithStops }): string {
  return `${data.number} ${data.name}`;
}

export default function TrainPage({ data }: PageProps<typeof loader>): Node {
  const first = data.stops[0];
  const last = data.stops.at(-1);
  const runMinutes =
    first !== undefined && last !== undefined && first.depMin !== null && last.arrMin !== null
      ? (last.dayOffset - first.dayOffset) * 1440 + last.arrMin - first.depMin
      : null;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem] lg:items-start">
      <section className="grid gap-4">
        <div className="grid gap-1">
          <h1 className="font-display text-3xl font-bold md:text-4xl">
            <span className="font-mono text-2xl text-muted">{data.number}</span> {data.name}
          </h1>
          <p className="text-muted">
            {data.fromCode} to {data.toCode}, {data.distanceKm} km
            {runMinutes === null ? "" : `, ${formatDuration(runMinutes)}`}, {data.stops.length}{" "}
            halts
          </p>
        </div>
        <Card className="p-4">
          <RouteTimeline stops={data.stops} />
        </Card>
      </section>
      <aside className="grid gap-4">
        <Card className="grid gap-3 p-4">
          <h2 className="font-display text-lg font-semibold">Classes</h2>
          <div className="flex flex-wrap gap-1.5">
            {data.classes.map((cls) => (
              <ClassChip cls={cls} />
            ))}
          </div>
          <p className="text-xs text-muted">Runs daily (the 2016 dataset has no running days).</p>
        </Card>
        {data.returnTrain === null ? null : (
          <a
            href={`/trains/${data.returnTrain}`}
            className="rounded-lg border border-line bg-surface px-4 py-3 text-sm hover:border-primary"
          >
            Return train <span className="font-mono">{data.returnTrain}</span>
          </a>
        )}
      </aside>
    </div>
  );
}
