// The advisory feed is server only: no browser build of @fast/core reaches it.
import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

const CORE = resolve(import.meta.dir, "..", "..", "src");

describe("advisories: never in a client bundle", () => {
  it("the browser entries of @fast/core do not import the feed", async () => {
    const result = await Bun.build({
      entrypoints: [resolve(CORE, "index.ts"), resolve(CORE, "client.ts")],
      target: "browser",
      metafile: true,
      external: ["node:*", "bun:*"],
    });
    expect(result.success).toBe(true);
    const inputs = Object.keys(result.metafile?.inputs ?? {});
    expect(inputs.length).toBeGreaterThan(10);
    expect(inputs.filter((file) => file.includes("advisories"))).toEqual([]);
  });
});
