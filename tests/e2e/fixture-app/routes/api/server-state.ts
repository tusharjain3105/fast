import { type Ctx } from "@fast/core";

import { loaderHits, shared } from "../../stores/server-state.store";

// A server write outside any render: ignored, the store keeps its initial value (PRD-117).
export function POST({ query }: Ctx): { mode: string; previous: string; hits: number } {
  const previous = shared.loaderMode;
  shared.loaderMode = query.mode ?? "api";
  loaderHits.value += 1;
  return { mode: shared.loaderMode, previous, hits: loaderHits.value };
}
