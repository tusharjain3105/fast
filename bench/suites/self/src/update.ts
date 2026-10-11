import type { State } from "@fast/core";

import type { Scenario } from "../../../harness/src/runner";
import type { Versioned } from "../../../harness/src/schema";
import type { Core } from "./core";
import { elapsedMs, TIMING_TOLERANCE } from "./timing";

// One write takes a few microseconds, below what a single timer read resolves well,
// so updateOne times a run of writes and reports the mean of one.
const WRITES_PER_SAMPLE = 1000;

interface UpdateFixture {
  signals: State<number>[];
  root: HTMLElement;
}

function buildFixture(core: Core, bindings: number): UpdateFixture {
  core.setSSR(false);
  const signals = Array.from({ length: bindings }, () => core.state(0));
  const root = document.createElement("div");
  for (const signal of signals) {
    root.appendChild(
      core.h(
        "span",
        null,
        core.compute(() => signal.value),
      ),
    );
  }
  return { signals, root };
}

/** N text bindings, one signal each: one write should cost the same at any N. */
export function updateScenario(core: Core, bindings: number, framework: Versioned): Scenario {
  let fixture: UpdateFixture | null = null;
  let tick = 0;
  return {
    name: `update/bindings=${bindings}`,
    framework,
    warmup: 5,
    iterations: 20,
    metrics: {
      updateOne: { unit: "us", better: "lower", tolerance: TIMING_TOLERANCE },
      updateAll: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
    },
    run: () => {
      fixture ??= buildFixture(core, bindings);
      const { signals, root } = fixture;
      core.setSSR(false);
      const one = elapsedMs(() => {
        for (let write = 0; write < WRITES_PER_SAMPLE; write++) {
          tick += 1;
          // A stride coprime with any binding count, so the writes spread over the list.
          const target = signals[(tick * 7919) % bindings];
          if (target !== undefined) target.value = tick;
        }
      });
      tick += 1;
      const next = tick;
      const all = elapsedMs(() =>
        core.batch(() => signals.forEach((signal) => (signal.value = next))),
      );
      if (root.lastChild?.textContent !== String(next)) {
        throw new Error(
          `update/bindings=${bindings}: the DOM did not update, nothing was measured`,
        );
      }
      return { updateOne: (one / WRITES_PER_SAMPLE) * 1000, updateAll: all };
    },
  };
}
