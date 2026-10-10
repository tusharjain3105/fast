import { join } from "node:path";

import type { Scenario } from "../../../harness/src/runner";
import type { Versioned } from "../../../harness/src/schema";
import { TIMING_TOLERANCE } from "./timing";

const serverScript = join(import.meta.dir, "cold-start-server.ts");

async function readListeningPort(stream: ReadableStream<Uint8Array>): Promise<number> {
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of stream) {
    buffered += decoder.decode(chunk, { stream: true });
    const match = /listening (\d+)/.exec(buffered);
    if (match?.[1] !== undefined) return Number(match[1]);
  }
  throw new Error(`cold-start: the server exited before listening. Output: ${buffered}`);
}

/** A new Bun process importing Fast, from spawn to listening and to the first SSR response. */
export function coldStartScenario(framework: Versioned, cwd: string): Scenario {
  return {
    name: "cold-start",
    framework,
    warmup: 2,
    iterations: 20,
    metrics: {
      listening: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
      firstResponse: { unit: "ms", better: "lower", tolerance: TIMING_TOLERANCE },
    },
    run: async () => {
      const start = performance.now();
      const child = Bun.spawn([process.execPath, serverScript], {
        cwd,
        stdout: "pipe",
        stderr: "inherit",
      });
      try {
        const port = await readListeningPort(child.stdout);
        const listening = performance.now() - start;
        const response = await fetch(`http://127.0.0.1:${port}/`);
        const body = await response.text();
        const firstResponse = performance.now() - start;
        if (!response.ok || !body.includes("Rendered by Fast.")) {
          throw new Error(`cold-start: unexpected response ${response.status}`);
        }
        return { listening, firstResponse };
      } finally {
        child.kill();
        await child.exited;
      }
    },
  };
}
