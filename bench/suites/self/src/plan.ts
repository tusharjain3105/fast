import type { Versioned } from "../../../harness/src/schema";

export interface Plan {
  framework: Versioned;
  quick: boolean;
  warmup: (full: number) => number;
  iterations: (full: number) => number;
}

// Quick mode exists for the suite's own tests: same scenarios, far fewer samples.
export function createPlan(framework: Versioned, quick: boolean): Plan {
  return {
    framework,
    quick,
    warmup: (full) => (quick ? 1 : full),
    iterations: (full) => (quick ? Math.min(full, 3) : full),
  };
}
