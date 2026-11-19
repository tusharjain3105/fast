import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { appUsesPersist } from "../src/persist-usage";

const made: string[] = [];
function app(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "fast-persist-usage-"));
  made.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
afterAll(() => {
  for (const root of made) rmSync(root, { recursive: true, force: true });
});

describe("appUsesPersist() (PRD-140)", () => {
  it("finds persist: in any of the app's modules", () => {
    expect(appUsesPersist(app({ "stores/recent.ts": 'state([], { persist: "recent" });' }))).toBe(
      true,
    );
    expect(
      appUsesPersist(app({ "routes/index.tsx": "store(x, {\n  persist: { key: 'k' } })" })),
    ).toBe(true);
  });

  it("is false for an app without it, and ignores node_modules and build output", () => {
    expect(appUsesPersist(app({ "routes/index.tsx": "const n = state(1);" }))).toBe(false);
    expect(
      appUsesPersist(
        app({
          "routes/index.tsx": "const n = state(1);",
          "node_modules/pkg/index.ts": 'state(0, { persist: "x" })',
          ".fast/dist/a.js": 'state(0, { persist: "x" })',
        }),
      ),
    ).toBe(false);
  });
});
