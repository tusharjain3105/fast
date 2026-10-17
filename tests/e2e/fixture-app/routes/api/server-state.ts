import { type Ctx } from "@fast/core";

import { loaderHits, shared } from "../../stores/server-state.store";

// A write outside any render: one value for every caller, and fast dev does not warn.
export function POST({ query }: Ctx): { mode: string; previous: string; hits: number } {
  const previous = shared.loaderMode;
  shared.loaderMode = query.mode ?? "api";
  loaderHits.value += 1;
  return { mode: shared.loaderMode, previous, hits: loaderHits.value };
}
