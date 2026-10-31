import { compute, type State } from "@fast/core";
import TrainFront from "~icons/lucide/train-front";

import type { RunningStatus } from "../../server/domain/running";
import { formatMinutes } from "../format";
import { read } from "../read";

export interface LineStop {
  seq: number;
  station: string;
  distanceKm: number;
}

/**
 * The route as a line, halts placed by distance, and the train's marker moving along it: the
 * app's one signature motion (a CSS transition, switched off for reduced motion).
 */
export function LiveLine(props: { stops: LineStop[]; status: State<RunningStatus> }): Node {
  const stops = read(props.stops);
  const status = props.status;
  const total = Math.max(1, stops.at(-1)?.distanceKm ?? 1);
  const position = (seq: number | null): number => {
    const stop = stops.find((item) => item.seq === seq);
    return stop === undefined ? 0 : (stop.distanceKm / total) * 100;
  };
  const left = compute(() => {
    const value = status.value;
    if (value.phase === "not-started") return 0;
    if (value.phase === "arrived") return 100;
    const from = position(value.lastSeq);
    return from + (position(value.nextSeq) - from) * value.progress;
  });

  return (
    <div className="relative mx-3 h-16" aria-hidden="true">
      <div className="absolute inset-x-0 top-7 h-1 rounded bg-line" />
      <div
        className="absolute left-0 top-7 h-1 rounded bg-action transition-[width] duration-1000 ease-out"
        style={compute(() => `width: ${left.value}%`)}
      />
      {stops.map((stop) => (
        <div className="absolute top-5 -translate-x-1/2" style={`left: ${position(stop.seq)}%`}>
          <div className="mx-auto size-5 rounded-full border-2 border-action bg-surface" />
          <div className="mt-1 hidden font-display text-xs font-semibold sm:block">
            {stop.station}
          </div>
        </div>
      ))}
      <div
        data-testid="live-marker"
        data-last={compute(() => String(status.value.lastSeq ?? ""))}
        data-next={compute(() => String(status.value.nextSeq ?? ""))}
        data-as-of={compute(() => String(status.value.asOf))}
        className="absolute top-3 -translate-x-1/2 transition-[left] duration-1000 ease-out"
        style={compute(() => `left: ${left.value}%`)}
      >
        <div className="grid size-9 place-items-center rounded-full bg-accent text-[#111827] shadow-lg">
          <TrainFront className="size-5" />
        </div>
      </div>
    </div>
  ) as Node;
}

export function expectedLabel(epochMs: number | null): string {
  if (epochMs === null || !Number.isFinite(epochMs)) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(epochMs);
  return parts === "24:00" ? formatMinutes(0) : parts;
}
