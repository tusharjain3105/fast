import type { Stop } from "../../server/repo/trains.server";
import { dayLabel, formatDuration, formatMinutes } from "../format";

export function RouteTimeline({ stops }: { stops: Stop[] }): Node {
  const first = stops[0]?.dayOffset ?? 1;
  return (
    <ol className="grid">
      {stops.map((stop, index) => {
        const halt =
          stop.arrMin !== null && stop.depMin !== null
            ? (stop.depMin - stop.arrMin + 1440) % 1440
            : null;
        const day = dayLabel(stop.dayOffset - first + 1);
        const edge = index === 0 || index === stops.length - 1;
        return (
          <li data-testid="halt" className="grid grid-cols-[3.5rem_1.25rem_1fr_auto] gap-x-3">
            <span className="tabular pt-3 text-right font-display text-lg font-semibold">
              {formatMinutes(stop.depMin ?? stop.arrMin ?? 0)}
            </span>
            <span className="relative flex justify-center" aria-hidden="true">
              <span
                className={`absolute inset-y-0 w-0.5 bg-line ${index === 0 ? "top-1/2" : ""} ${index === stops.length - 1 ? "bottom-1/2" : ""}`}
              />
              <span
                className={`relative mt-4 size-3 rounded-full border-2 ${edge ? "border-accent bg-accent" : "border-primary bg-surface"}`}
              />
            </span>
            <span className="grid py-2">
              <span>
                <a
                  href={`/stations/${stop.station}`}
                  className="font-display text-lg font-semibold hover:underline"
                >
                  {stop.station}
                </a>{" "}
                <span className="text-muted">{stop.stationName}</span>
              </span>
              <span className="text-xs text-muted">
                {stop.arrMin === null ? "Starts" : `Arrives ${formatMinutes(stop.arrMin)}`}
                {halt !== null && halt > 0 ? `, halts ${formatDuration(halt)}` : ""}
                {stop.depMin === null ? ", terminates" : ""}
                {day === "" ? "" : ` (${day})`}
              </span>
            </span>
            <span className="tabular pt-3 text-sm text-muted">{stop.distanceKm} km</span>
          </li>
        );
      })}
    </ol>
  ) as Node;
}
