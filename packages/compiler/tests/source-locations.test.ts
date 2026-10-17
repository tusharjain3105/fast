import { describe, expect, it } from "bun:test";

import { stripServerExports, transform } from "../src/index";

// PRD-118: in the dev browser build each <Show>, <Switch> and <Match> carries its
// source location and condition, so a hydration mismatch warning can say where.

const SOURCE = `import { Show, Switch, Match } from "@fast/core";
import { authPreset, mode } from "./store";

export default function Layout({ children }) {
  return (
    <div>
      <Show when={!!authPreset}>
        {children}
      </Show>
      <Switch>
        <Match when={mode.value === "a"}>a</Match>
      </Switch>
    </div>
  );
}
`;

describe("transform() — source locations", () => {
  it("records the file, line and condition of a <Show> relative to sourceRoot", () => {
    const { code } = transform("/app/routes/auth/_layout.tsx", SOURCE, { sourceRoot: "/app" });
    expect(code).toContain('__loc={"routes/auth/_layout.tsx:7:7"}');
    expect(code).toContain('__expr={"!!authPreset"}');
  });

  it("records a <Switch> location and each <Match> condition", () => {
    const { code } = transform("/app/routes/auth/_layout.tsx", SOURCE, { sourceRoot: "/app" });
    expect(code).toContain('__loc={"routes/auth/_layout.tsx:10:7"}');
    expect(code).toContain('__expr={"mode.value === \\"a\\""}');
  });

  it("records nothing without sourceRoot", () => {
    for (const options of [{}, { ssr: true }, { hmr: true }]) {
      const { code } = transform("/app/routes/auth/_layout.tsx", SOURCE, options);
      expect(code).not.toContain("__loc");
      expect(code).not.toContain("__expr");
    }
  });

  it("keeps every source line in place", () => {
    const { code } = transform("/app/routes/auth/_layout.tsx", SOURCE, { sourceRoot: "/app" });
    const lines = code.split("\n");
    expect(lines.findIndex((line) => line.includes("<Switch")) + 1).toBe(10);
  });
});

describe("stripServerExports() — line numbers", () => {
  it("a stripped handler keeps the lines after it where they were", () => {
    const source = `export async function GET() {\n  return new Response("x");\n}\n\nexport default function Page() {\n  return <p>page</p>;\n}\n`;
    const { code } = stripServerExports("/app/routes/page.tsx", source);
    expect(code).not.toContain("GET");
    expect(code.split("\n").findIndex((line) => line.includes("function Page")) + 1).toBe(5);
  });
});
