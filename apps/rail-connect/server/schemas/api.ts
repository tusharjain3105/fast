import { z } from "zod";

export const StopJson = z.object({
  seq: z.number(),
  station: z.string(),
  stationName: z.string(),
  arrives: z.string().nullable(),
  departs: z.string().nullable(),
  day: z.number(),
  km: z.number(),
});

export const TrainJson = z.object({
  number: z.string(),
  name: z.string(),
  type: z.string(),
  from: z.string(),
  to: z.string(),
  distanceKm: z.number(),
  classes: z.array(z.string()),
  stops: z.array(StopJson),
});

export const StationJson = z.object({
  code: z.string(),
  name: z.string(),
  state: z.string().nullable(),
  zone: z.string().nullable(),
  lat: z.number(),
  lng: z.number(),
  trains: z.number(),
});
