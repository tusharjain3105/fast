import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { applyRenderMode, renderModeEdit } from "../src/studio/apply";

// ---------------------------------------------------------------------------
// PRD-82 Task 5: Speed's Apply writes one line into the page
// ---------------------------------------------------------------------------
describe("renderModeEdit() — where the line goes", () => {
  it("goes after the last import, with a blank line either side", () => {
    const source = `import { state } from "@fast/core";
import {
  helper,
} from "../lib/helper";

export default function About() {
  return <p>About</p>;
}
`;
    const edit = renderModeEdit(source, "static");
    expect(edit.source).toBe(`import { state } from "@fast/core";
import {
  helper,
} from "../lib/helper";

export const renderMode = "static";

export default function About() {
  return <p>About</p>;
}
`);
    expect(edit.line).toBe(6);
  });

  it("goes after a leading comment when there are no imports", () => {
    const source = `// The about page.
// Nothing reactive.
export default function About() {
  return <p>About</p>;
}
`;
    const edit = renderModeEdit(source, "isr");
    expect(edit.source.split("\n").slice(0, 4)).toEqual([
      "// The about page.",
      "// Nothing reactive.",
      'export const renderMode = "isr";',
      "",
    ]);
    expect(edit.line).toBe(3);
  });

  it("refuses a page that already exports a render mode", () => {
    expect(() => renderModeEdit('export const renderMode = "ssr";\n', "static")).toThrow(
      "already exports renderMode",
    );
  });

  it("shows the change as a diff with context", () => {
    const edit = renderModeEdit('import a from "a";\n\nexport default a;\n', "static");
    expect(edit.diff).toEqual([
      { kind: "context", text: 'import a from "a";' },
      { kind: "add", text: "" },
      { kind: "add", text: 'export const renderMode = "static";' },
      { kind: "context", text: "" },
      { kind: "context", text: "export default a;" },
    ]);
  });
});

describe("applyRenderMode() — the file", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fast-apply-"));
    mkdirSync(join(root, "routes", "about"), { recursive: true });
    writeFileSync(
      join(root, "routes", "about", "page.tsx"),
      "export default () => <p>About</p>;\n",
    );
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("writes the edit into a page under routes/", () => {
    const result = applyRenderMode(root, "routes/about/page.tsx", "static");
    expect(result.line).toBe(1);
    expect(readFileSync(join(root, "routes/about/page.tsx"), "utf8")).toStartWith(
      'export const renderMode = "static";',
    );
  });

  it("refuses a file outside routes/", () => {
    writeFileSync(join(root, "server.ts"), "export default 1;\n");
    expect(() => applyRenderMode(root, "server.ts", "static")).toThrow("only edits pages");
    expect(() => applyRenderMode(root, "routes/../server.ts", "static")).toThrow(
      "only edits pages",
    );
  });

  it("edits under the directory routesDir names, and nowhere else", () => {
    mkdirSync(join(root, "app"), { recursive: true });
    writeFileSync(join(root, "app", "home.tsx"), "export default () => <p>Home</p>;\n");
    applyRenderMode(root, "app/home.tsx", "isr", "app");
    expect(readFileSync(join(root, "app/home.tsx"), "utf8")).toStartWith(
      'export const renderMode = "isr";',
    );
    expect(() => applyRenderMode(root, "routes/about/page.tsx", "static", "app")).toThrow(
      "only edits pages under app/",
    );
  });
});
