import { error } from "@fast/core";
import { route } from "@fast/core/server";
import { z } from "zod";

import { trainByNumber } from "../../../../server/repo/trains.server";
import { TrainJson } from "../../../../server/schemas/api";
import { formatMinutes } from "../../../../ui/format";

export const GET = route(
  {
    params: z.object({
      number: z
        .string()
        .trim()
        .regex(/^\d{4,5}$/),
    }),
    response: TrainJson,
  },
  ({ params }) => {
    const train = trainByNumber(params.number);
    if (train === null) throw error(404, "No such train");
    return {
      number: train.number,
      name: train.name,
      type: train.type,
      from: train.fromCode,
      to: train.toCode,
      distanceKm: train.distanceKm,
      classes: train.classes,
      stops: train.stops.map((stop) => ({
        seq: stop.seq,
        station: stop.station,
        stationName: stop.stationName,
        arrives: stop.arrMin === null ? null : formatMinutes(stop.arrMin),
        departs: stop.depMin === null ? null : formatMinutes(stop.depMin),
        day: stop.dayOffset,
        km: stop.distanceKm,
      })),
    };
  },
);
