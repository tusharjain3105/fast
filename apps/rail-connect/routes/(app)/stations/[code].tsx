import { error, type LoaderArgs, type PageProps } from "@fast/core";

import {
  type NearbyStation,
  type Station,
  nearbyStations,
  stationByCode,
  topStations,
} from "../../../server/repo/stations.server";
import { type Departure, departuresFrom } from "../../../server/repo/trains.server";
import { formatMinutes } from "../../../ui/format";
import { Card } from "../../../ui/primitives";

export const renderMode = "static";

const FIRST = 25;

// The 500 busiest stations are pre-rendered by `fast build`; the rest render on first visit.
export function params(): Array<{ code: string }> {
  return topStations(500).map((code) => ({ code }));
}

interface StationData {
  station: Station;
  departures: Departure[];
  nearby: NearbyStation[];
}

export function loader({ params }: LoaderArgs<"/stations/[code]">): StationData {
  const station = stationByCode(params.code);
  if (station === null) throw error(404, "No such station");
  return {
    station,
    departures: departuresFrom(station.code),
    nearby: nearbyStations(station.code),
  };
}

export function title(_params: unknown, { data }: { data: StationData }): string {
  return `${data.station.name} (${data.station.code})`;
}

export default function StationPage({ data }: PageProps<typeof loader>): Node {
  const { station } = data;
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem] lg:items-start">
      <section className="grid gap-4">
        <div className="grid gap-1">
          <h1 className="font-display text-3xl font-bold md:text-4xl">
            {station.code} <span className="text-muted">{station.name}</span>
          </h1>
          <p className="text-muted">
            {[
              station.state,
              station.zone === null ? null : `${station.zone} zone`,
              station.trainCount > 0 ? `${station.trainCount} trains stop here` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <Card className="overflow-hidden">
          <h2 className="border-b border-line bg-primary px-4 py-2 font-display text-lg font-semibold tracking-wide text-primary-ink">
            Departures
          </h2>
          {data.departures.length === 0 ? (
            <p className="p-4 text-sm text-muted">No reserved trains depart from here.</p>
          ) : (
            <div>
              <ul className="divide-y divide-line">
                {data.departures.slice(0, FIRST).map((departure) => (
                  <li
                    data-testid="departure"
                    className="grid grid-cols-[4rem_1fr_auto] items-baseline gap-3 px-4 py-2"
                  >
                    <span className="tabular font-display text-xl font-semibold">
                      {formatMinutes(departure.depMin)}
                    </span>
                    <a href={`/trains/${departure.number}`} className="truncate hover:underline">
                      <span className="font-mono text-sm text-muted">{departure.number}</span>{" "}
                      {departure.name}
                    </a>
                    <span className="font-display text-sm text-muted" title={departure.toName}>
                      {departure.toCode}
                    </span>
                  </li>
                ))}
              </ul>
              {data.departures.length > FIRST ? (
                <details className="border-t border-line">
                  <summary className="cursor-pointer px-4 py-2 text-sm font-semibold">
                    Show all {data.departures.length} departures
                  </summary>
                  <ul className="divide-y divide-line">
                    {data.departures.slice(FIRST).map((departure) => (
                      <li
                        data-testid="departure"
                        className="grid grid-cols-[4rem_1fr_auto] items-baseline gap-3 px-4 py-2"
                      >
                        <span className="tabular font-display text-xl font-semibold">
                          {formatMinutes(departure.depMin)}
                        </span>
                        <a
                          href={`/trains/${departure.number}`}
                          className="truncate hover:underline"
                        >
                          <span className="font-mono text-sm text-muted">{departure.number}</span>{" "}
                          {departure.name}
                        </a>
                        <span className="font-display text-sm text-muted" title={departure.toName}>
                          {departure.toCode}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </div>
          )}
        </Card>
      </section>
      <aside>
        <Card className="grid gap-2 p-4" data-testid="nearby">
          <h2 className="font-display text-lg font-semibold">Nearby stations</h2>
          {data.nearby.length === 0 ? (
            <p className="text-sm text-muted">None within 5 km.</p>
          ) : (
            <ul className="grid gap-1 text-sm">
              {data.nearby.map((near) => (
                <li className="flex justify-between gap-2">
                  <a href={`/stations/${near.code}`} className="hover:underline">
                    <span className="font-display font-semibold">{near.code}</span> {near.name}
                  </a>
                  <span className="tabular text-muted">{near.km} km</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted">
            The trip planner uses these for short road transfers.
          </p>
        </Card>
      </aside>
    </div>
  );
}
