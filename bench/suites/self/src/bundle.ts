import { join } from "node:path";

import type { Scenario } from "../../../harness/src/runner";
import type { Plan } from "./plan";

const entry = join(import.meta.dir, "bundle-entry.ts");

/** The counter app's client bundle, built the way `fast build` builds the client. */
export function bundleScenario(plan: Plan): Scenario {
  return {
    name: "bundle/counter",
    framework: plan.framework,
    warmup: plan.warmup(1),
    iterations: plan.iterations(3),
    metrics: {
      minifiedBytes: { unit: "bytes", better: "lower" },
      gzipBytes: { unit: "bytes", better: "lower" },
    },
    run: async () => {
      const result = await Bun.build({
        entrypoints: [entry],
        target: "browser",
        format: "esm",
        minify: true,
      });
      if (!result.success) {
        throw new Error(`bundle/counter: build failed: ${result.logs.map(String).join("\n")}`);
      }
      const chunks = await Promise.all(
        result.outputs
          .filter((output) => output.kind !== "sourcemap")
          .map(async (output) => new Uint8Array(await output.arrayBuffer())),
      );
      const bytes = Buffer.concat(chunks);
      return { minifiedBytes: bytes.length, gzipBytes: Bun.gzipSync(bytes).length };
    },
  };
}
