import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

// PRD-116: the dev shared-state warning names lines from server stack traces, and
// the server runs the compiler's output with no source map. The injected
// `@fast/core` import must not move any line of the source.

const BODY = `const marker2 = "line-2";
export default function Page() {
  const count = state(0); // line-4
  return <button onClick={() => count.value++}>{count.value}</button>;
}
const marker7 = "line-7";
`;

const CASES: Record<string, string> = {
  "a first-line comment": `// a comment\n${BODY}`,
  "a shebang": `#!/usr/bin/env bun\n${BODY}`,
  "an existing @fast/core import": `import { state } from "@fast/core";\n${BODY}`,
  "an existing other import": `import { helper } from "./helper";\n${BODY}`,
};

const OPTIONS: Record<string, Parameters<typeof transform>[2]> = {
  plain: {},
  ssr: { ssr: true },
  devtools: { devtools: true },
  hmr: { hmr: true },
};

function lineOf(lines: string[], needle: string): number {
  return lines.findIndex((line) => line.includes(needle)) + 1;
}

describe("transform() - the injected import keeps every source line in place", () => {
  for (const [label, source] of Object.entries(CASES)) {
    for (const [mode, options] of Object.entries(OPTIONS)) {
      it(`${label}, ${mode} - same lines, and the import is injected`, () => {
        const { code } = transform("/app/routes/page.tsx", source, options);
        const lines = code.split("\n");
        expect(code).toMatch(/import \{[^}]*\bcompute\b[^}]*\} from "@fast\/core"/);
        expect(lineOf(lines, `"line-2"`)).toBe(2);
        expect(lineOf(lines, "// line-4")).toBe(4);
        expect(lineOf(lines, `"line-7"`)).toBe(7);
        // HMR appends its metadata after the source; nothing else may add a line.
        if (mode !== "hmr") expect(lines.length).toBe(source.split("\n").length);
      });
    }
  }

  for (const [mode, options] of Object.entries(OPTIONS)) {
    it(`a shebang, ${mode} - stays the first line`, () => {
      const { code } = transform("/app/routes/page.tsx", CASES["a shebang"], options);
      expect(code.startsWith("#!/usr/bin/env bun\n")).toBe(true);
    });
  }
});
