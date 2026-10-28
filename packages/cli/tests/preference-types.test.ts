import { afterAll, describe, expect, it } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-144 task 2: .fast/routes.d.ts registers fast.config.ts's type, so preference(name)
// knows each declared name and its values.

const TYPED = fixtureDir("preference-types");
const OPEN = fixtureDir("preference-types-open");

afterAll(() => {
  rmSync(TYPED, { recursive: true, force: true });
  rmSync(OPEN, { recursive: true, force: true });
});

const CONFIG = `import { defineConfig } from "@fast/core/config";
export default defineConfig({
  title: "Typed",
  preferences: {
    theme: { values: ["light", "dark"], default: "system",
             system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" } },
    fontScale: { type: "number", min: 0.8, max: 1.6, step: 0.05, default: 1, target: { cssVar: "--font-scale" } },
    density: { values: ["comfortable", "compact"], default: "comfortable",
               apply: (value, html) => html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px") },
    accent: { type: "string", pattern: /#[0-9a-f]{6}/i, default: "#336699" },
  },
});
`;

const PAGE = `import { preference } from "@fast/core";
export default function Page(): string {
  const theme = preference("theme");
  const choice: "light" | "dark" | "system" = theme.value;
  theme.value = "dark";
  theme.value = "system";
  const scale: number = preference("fontScale").value;
  preference("fontScale").value = 1.2;
  const density: "comfortable" | "compact" = preference("density").value;
  const accent: string = preference("accent").value;
  const applied: "light" | "dark" = theme.applied;
  const appliedScale: number = preference("fontScale").applied;
  // @ts-expect-error applied never holds "system"
  const neverSystem: "system" = theme.applied;
  // @ts-expect-error applied is read-only
  theme.applied = "dark";
  // @ts-expect-error "blue" is not a theme
  theme.value = "blue";
  // @ts-expect-error density has no "system" choice
  preference("density").value = "system";
  // @ts-expect-error a number preference takes numbers
  preference("fontScale").value = "big";
  // @ts-expect-error "nope" is not declared
  preference("nope");
  return String([choice, scale, density, accent, applied, appliedScale, neverSystem]);
}
`;

// ---------------------------------------------------------------------------
// Task 2: preference() types
// ---------------------------------------------------------------------------

describe("preference(): typed from fast.config.ts", () => {
  it("names, value unions and number types come from the config", () => {
    writeFixture(TYPED, { "fast.config.ts": CONFIG, "routes/index.tsx": PAGE });
    writeRouteMap(TYPED, createRouteIndex(join(TYPED, "routes")).files());
    expect(readFileSync(join(TYPED, ".fast", "routes.d.ts"), "utf8")).toContain(
      'config: typeof import("../fast.config") extends { default: infer C } ? C : never;',
    );
    const result = typecheck(TYPED);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);

  it("any name and a string or number before the map exists", () => {
    writeFixture(OPEN, {
      "routes/index.tsx": `import { preference } from "@fast/core";
export default function Page(): string {
  const value: string | number = preference("anything").value;
  return String(value);
}
`,
    });
    const result = typecheck(OPEN);
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
  }, 60_000);
});
