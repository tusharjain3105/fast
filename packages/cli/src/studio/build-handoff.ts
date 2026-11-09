// PRD-154 step 3: where Build it hands a complete plan. Step 4 (FR3, FR8) replaces this with
// the build on a branch from a checkpoint; until then nothing is written and the plan stays in
// .fast/studio/plan.json for that step to pick up.

import type { PlanDoc } from "./ui/onboarding/plan";

export interface Handoff {
  started: boolean;
  message: string;
}

export function handOffPlan(_plan: PlanDoc): Handoff {
  return {
    started: false,
    message:
      "Building comes in the next step of Studio. Your plan is complete and saved in .fast/studio/plan.json; nothing was written to the app.",
  };
}
