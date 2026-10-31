import { rpc } from "@fast/core/server";
import { z } from "zod";

import { withinLimit } from "./limits.server";
import { suggestStations } from "./repo/stations.server";

const Suggestion = z.object({ code: z.string(), name: z.string() });

export const suggest = rpc(
  z.tuple([z.string().trim().max(40)]),
  async (query) => {
    withinLimit("suggest");
    return suggestStations(query).map(({ code, name }) => ({ code, name }));
  },
  { response: z.array(Suggestion) },
);
