import type { Scenario } from "../../../harness/src/runner";
import type { Versioned } from "../../../harness/src/schema";
import type { Core } from "./core";
import { rowsPage } from "./hydrate";
import { TIMING_TOLERANCE } from "./timing";

// A render of a small page is well under a millisecond; time a run and report one.
const RENDERS_PER_SAMPLE = 20;

/** renderToString of the hydration page: the work one SSR request does, minus the socket. */
export function ssrScenario(core: Core, rows: number, framework: Versioned): Scenario {
  const page = rowsPage(core, rows);
  return {
    name: `ssr/rows=${rows}`,
    framework,
    warmup: 10,
    iterations: 30,
    metrics: { render: { unit: "us", better: "lower", tolerance: TIMING_TOLERANCE } },
    run: async () => {
      let html = "";
      const start = performance.now();
      for (let render = 0; render < RENDERS_PER_SAMPLE; render++) {
        html = await core.renderToString(page.Page);
      }
      const render = ((performance.now() - start) / RENDERS_PER_SAMPLE) * 1000;
      if (!html.includes(`Row ${rows - 1}: 0`)) {
        throw new Error(`ssr/rows=${rows}: the rendered page is missing its last row`);
      }
      return { render };
    },
  };
}
