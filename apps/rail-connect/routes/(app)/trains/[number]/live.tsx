import { compute, Dynamic, error, type LoaderArgs, type PageProps, state, url } from "@fast/core";
import { live } from "@fast/core/client";

import { parseDay } from "../../../../server/domain/dates";
import {
  defaultRunDate,
  type RunningStatus,
  type SimStop,
  simulate,
} from "../../../../server/domain/running";
import { trainByNumber } from "../../../../server/repo/trains.server";
import { formatDate, formatMinutes } from "../../../../ui/format";
import { Card, Skeleton } from "../../../../ui/primitives";
import { expectedLabel, LiveLine } from "../../../../ui/rail/live-line";
import { read } from "../../../../ui/read";

// The schedule is the cached shell; where the train is right now is a per-request hole.
export const renderMode = "ppr";

interface LiveData {
  number: string;
  name: string;
  type: string;
  stops: (SimStop & { stationName: string })[];
}

export function loader({ params }: LoaderArgs<"/trains/[number]/live">): LiveData {
  const train = trainByNumber(params.number);
  if (train === null) throw error(404, "No such train");
  return { number: train.number, name: train.name, type: train.type, stops: train.stops };
}

export function title(_params: unknown, { data }: { data: LiveData }): string {
  return `${data.number} running status`;
}

function phaseLabel(status: RunningStatus, stops: LiveData["stops"]): string {
  if (status.phase === "not-started") return "Not started";
  if (status.phase === "arrived") return `Arrived at ${stops.at(-1)?.station ?? ""}`;
  if (status.atStation)
    return `At ${stops.find((stop) => stop.seq === status.lastSeq)?.station ?? ""}`;
  return "Running";
}

function delayLabel(minutes: number): string {
  if (minutes <= 0) return "On time";
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}h ${minutes % 60}m late` : `${minutes} min late`;
}

// Pure but per request: the server renders it with its own clock, hydration keeps that text,
// and the stream moves it on from the server's clock, never the browser's.
function LiveStatus(props: { number: string; type: string; stops: LiveData["stops"] }): Node {
  const stops = read(props.stops);
  const number = read(props.number);
  const query = url.query;
  const atParam = Number(query.at);
  const at = Number.isFinite(atParam) && atParam > 0 ? atParam : 0;
  const now = at > 0 ? at : Date.now();
  // A missing or broken date means the run the person most likely wants: one still on the way.
  const date =
    query.date !== undefined && parseDay(query.date) !== null
      ? query.date
      : defaultRunDate({ train: read(props.number), type: read(props.type), stops, now });
  const status = state<RunningStatus>(
    simulate({ train: number, type: read(props.type), date, stops, now }),
  );
  const stream = new URLSearchParams({ date });
  if (at > 0) stream.set("at", String(at));
  if (query.every !== undefined) stream.set("every", query.every);
  // Keep trying for as long as the page is open: a stale position is worse than a retry.
  const feed = live(`/api/v1/live/${number}?${stream.toString()}`, {
    reconnect: { maxAttempts: Number.POSITIVE_INFINITY },
  });
  feed.on("status", (next) => {
    status.value = next as RunningStatus;
  });

  return (
    <div className="grid gap-4">
      <Card className="grid gap-3 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span
            data-testid="live-phase"
            aria-live="polite"
            className="font-display text-2xl font-bold"
          >
            {compute(() => phaseLabel(status.value, stops))}
          </span>
          <span className="tabular font-semibold text-rac">
            {compute(() =>
              status.value.phase === "not-started" ? "" : delayLabel(status.value.delayMin),
            )}
          </span>
        </div>
        <LiveLine stops={stops} status={status} />
        <p className="text-xs text-muted">
          Simulated. Indian Railways publishes no running-status feed, so this is a model, updated
          every 30 seconds. {formatDate(date)}.
        </p>
      </Card>
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-sunken text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Station</th>
              <th className="px-3 py-2">Scheduled</th>
              <th className="px-3 py-2">Expected</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {stops.map((stop, index) => (
              <tr
                className={compute(() => (status.value.stops[index]?.passed ? "text-muted" : ""))}
              >
                <td className="px-3 py-2">
                  <span className="font-display font-semibold">{stop.station}</span>{" "}
                  <span className="text-muted">{stop.stationName}</span>
                </td>
                <td className="tabular px-3 py-2">
                  {formatMinutes(stop.arrMin ?? stop.depMin ?? 0)}
                </td>
                <td className="tabular px-3 py-2 font-semibold">
                  {compute(() => {
                    const expected = status.value.stops[index];
                    return expectedLabel(expected?.expectedArr ?? expected?.expectedDep ?? null);
                  })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  ) as Node;
}

export default function LivePage({ data }: PageProps<typeof loader>): Node {
  return (
    <div className="grid gap-5">
      <div className="grid gap-1">
        <h1 className="font-display text-3xl font-bold">
          <span className="font-mono text-2xl text-muted">{data.number}</span> {data.name}
        </h1>
        <p className="text-muted">
          Running status.{" "}
          <a href={`/trains/${data.number}`} className="underline">
            Full schedule
          </a>
        </p>
      </div>
      <Dynamic fallback={<Skeleton className="h-64" />}>
        <LiveStatus number={data.number} type={data.type} stops={data.stops} />
      </Dynamic>
    </div>
  );
}
