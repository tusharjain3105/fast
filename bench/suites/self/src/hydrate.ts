import type { State } from "@fast/core";

import type { Scenario } from "../../../harness/src/runner";
import type { Versioned } from "../../../harness/src/schema";
import type { Core } from "./core";
import { elapsedMs, TIMING_TOLERANCE } from "./timing";

interface RowsPage {
  Page: () => Node;
  /** The signals of the latest Page() call, so a run can check hydration wired them. */
  latest: () => State<number>[];
}

/** A list of rows, each with a click handler and a reactive text binding. */
export function rowsPage(core: Core, rows: number): RowsPage {
  let signals: State<number>[] = [];
  function Page(): Node {
    signals = Array.from({ length: rows }, () => core.state(0));
    const items = signals.map((count, index) =>
      core.h(
        "li",
        null,
        core.h("button", { onClick: () => (count.value += 1) }, "+"),
        core.compute(() => `Row ${index}: ${count.value}`),
      ),
    );
    return core.h("main", null, core.h("h1", null, "Rows"), core.h("ul", null, ...items));
  }
  return { Page, latest: () => signals };
}

/** Server-rendered HTML in place, then hydrateApp timed alone: parsing is not Fast's cost. */
export function hydrateScenario(core: Core, rows: number, framework: Versioned): Scenario {
  const page = rowsPage(core, rows);
  let html: string | null = null;
  return {
    name: `hydrate/rows=${rows}`,
    framework,
    warmup: 5,
    iterations: 20,
    metrics: { hydrate: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE } },
    run: async () => {
      html ??= await core.renderToString(page.Page);
      document.body.innerHTML = `<div id="root">${html}</div>`;
      core.setSSR(false);
      const hydrate = elapsedMs(() => core.hydrateApp(page.Page));
      const button = document.querySelector("li button") as HTMLButtonElement | null;
      button?.click();
      const first = document.querySelector("li")?.textContent ?? "";
      if (!first.includes("Row 0: 1")) {
        throw new Error(`hydrate/rows=${rows}: the click did not update the row, got "${first}"`);
      }
      document.body.innerHTML = "";
      return { hydrate };
    },
  };
}
