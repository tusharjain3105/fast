import type { Database } from "bun:sqlite";

import { fetchDatameet } from "./import/fetch";
import { loadNetwork } from "./import/load";

// Run with: fast db:seed. Downloads datameet once into db/import/.cache.
export default async function seed(db: Database): Promise<void> {
  const report = await loadNetwork(db, await fetchDatameet());
  console.log(
    `rail network: ${report.stations} stations (${report.stationsSkipped} skipped), ` +
      `${report.trains} trains (${report.trainsSkipped} not reservable; dropped: ` +
      `${report.trainsDropped.untimed} untimed, ${report.trainsDropped.unknownEndpoint} unknown endpoint, ` +
      `${report.trainsDropped.tooFewHalts} too few halts), ${report.stops} stops, ${report.neighbours} transfer pairs`,
  );
}
