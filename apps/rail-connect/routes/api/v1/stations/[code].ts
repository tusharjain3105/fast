import { error } from "@fast/core";
import { route } from "@fast/core/server";
import { z } from "zod";

import { stationByCode } from "../../../../server/repo/stations.server";
import { StationJson } from "../../../../server/schemas/api";

export const GET = route(
  { params: z.object({ code: z.string().trim().min(1).max(8) }), response: StationJson },
  ({ params }) => {
    const station = stationByCode(params.code);
    if (station === null) throw error(404, "No such station");
    const { trainCount, ...rest } = station;
    return { ...rest, trains: trainCount };
  },
);
