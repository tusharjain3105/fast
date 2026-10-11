import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runScenario } from "../../../harness/src/runner";
import type { ImportedScenario } from "../../../harness/src/runner";
import { importResults } from "../src/import";

const fixtures = join(import.meta.dir, "fixtures", "results");
const chromium = { name: "chromium", version: "149.0.7827.55" };
const ALL = ["fast", "solid", "svelte", "react", "vue"];

function find(scenarios: ImportedScenario[], name: string, framework: string): ImportedScenario {
  const found = scenarios.find(
    (scenario) => scenario.name === name && scenario.framework.name === framework,
  );
  if (found === undefined) throw new Error(`no ${name} for ${framework}`);
  return found;
}

// ---------------------------------------------------------------------------
// Task 3: js-framework-benchmark results imported into the FR1 schema
// ---------------------------------------------------------------------------

describe("client import — js-framework-benchmark result files", () => {
  it("a CPU benchmark — total, script and paint in ms, with jfb's warmup count and every sample", () => {
    const { scenarios } = importResults(fixtures, { frameworks: ALL, browser: chromium });
    const run1k = find(scenarios, "jfb/01_run1k", "fast");
    expect(run1k.framework).toEqual({ name: "fast", version: "0.2.2" });
    expect(run1k.runtime).toEqual(chromium);
    expect(run1k.warmup).toBe(5);
    expect(Object.keys(run1k.metrics)).toEqual(["total", "script", "paint"]);
    expect(run1k.metrics.total).toEqual({ unit: "ms", better: "lower", tolerance: 0.2 });
    expect(run1k.samples.total).toEqual([44, 40, 42]);
  });

  it("names frameworks the harness way: react-hooks is react, the version comes from jfb", () => {
    const { scenarios } = importResults(fixtures, { frameworks: ALL, browser: chromium });
    const memory = find(scenarios, "jfb/22_run-memory", "react");
    expect(memory.framework).toEqual({ name: "react", version: "19.2.0" });
    expect(memory.warmup).toBe(0);
    expect(memory.metrics).toEqual({ memory: { unit: "MB", better: "lower", tolerance: 0.2 } });
    expect(memory.samples.memory).toEqual([4.5, 4.7]);
  });

  it("sizes are exact kB; first paint is a timing in ms", () => {
    const { scenarios } = importResults(fixtures, { frameworks: ALL, browser: chromium });
    expect(find(scenarios, "jfb/41_size-uncompressed", "vue").metrics).toEqual({
      size: { unit: "kB", better: "lower", tolerance: 0 },
    });
    expect(find(scenarios, "jfb/43_first-paint", "vue").metrics).toEqual({
      firstPaint: { unit: "ms", better: "lower", tolerance: 0.2 },
    });
  });

  it("skips the non-keyed Microsoft FAST entry and every framework not asked for", () => {
    const { scenarios } = importResults(fixtures, { frameworks: ["fast"], browser: chromium });
    expect(scenarios.map((scenario) => scenario.framework)).toEqual([
      { name: "fast", version: "0.2.2" },
    ]);
  });

  it("every imported scenario summarizes into a valid FR1 metric", async () => {
    const { scenarios } = importResults(fixtures, { frameworks: ALL, browser: chromium });
    expect(scenarios.length).toBe(6);
    for (const scenario of scenarios) {
      const result = await runScenario(scenario);
      for (const metric of Object.values(result.metrics)) expect(metric.samples).toBeGreaterThan(0);
    }
    const solid = await runScenario(find(scenarios, "jfb/01_run1k", "solid"));
    expect(solid.metrics.total?.median).toBe(32);
  });
});

describe("client import — failures are named", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-bench-jfb-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("a framework asked for with no result files — reported as missing, not silently dropped", () => {
    copyFileSync(
      join(fixtures, "fast-v0.2.2-keyed_01_run1k.json"),
      join(dir, "fast-v0.2.2-keyed_01_run1k.json"),
    );
    const { missing } = importResults(dir, { frameworks: ["fast", "solid"], browser: chromium });
    expect(missing).toEqual(["solid"]);
  });

  it("a malformed result file — throws naming the file", () => {
    writeFileSync(join(dir, "solid-v1.9.3-keyed_01_run1k.json"), "{not json");
    expect(() => importResults(dir, { frameworks: ["solid"], browser: chromium })).toThrow(
      "solid-v1.9.3-keyed_01_run1k.json",
    );
  });

  it("a benchmark the importer does not know — throws naming it, so a new jfb id is not mislabelled", () => {
    writeFileSync(
      join(dir, "solid-v1.9.3-keyed_99_new.json"),
      JSON.stringify({
        framework: "solid-v1.9.3-keyed",
        keyed: true,
        benchmark: "99_new",
        type: "cpu",
        values: { total: { values: [1] } },
      }),
    );
    expect(() => importResults(dir, { frameworks: ["solid"], browser: chromium })).toThrow(
      "99_new",
    );
  });
});
