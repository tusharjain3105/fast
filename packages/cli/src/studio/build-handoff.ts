// PRD-154 step 4: where Build it hands a complete plan. The build service validates it again at
// the build boundary and builds it on a branch; without one attached (a unit test of onboarding
// alone), the plan only stays saved.

import type { Answer } from "./claude-service";
import type { PlanDoc } from "./ui/onboarding/plan";

export interface Handoff {
  message: string;
}

export type HandOff = (plan: PlanDoc) => Promise<Answer<Handoff>>;

export const NO_BUILD_STEP =
  "No build step is attached here. Your plan is complete and saved in .fast/studio/plan.json; nothing was written to the app.";

export const BUILD_STARTED =
  "Studio is building your app on its own branch. Try it when it is done; nothing reaches your main branch until you keep it.";

export async function savedOnly(_plan: PlanDoc): Promise<Answer<Handoff>> {
  return { ok: true, message: NO_BUILD_STEP };
}
