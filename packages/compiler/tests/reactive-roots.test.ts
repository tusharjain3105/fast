import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseSync } from "oxc-parser";

import { SIGNAL_FACTORIES, STORE_FACTORIES, transform } from "../src/index";

// ---------------------------------------------------------------------------
// PRD-59 Task 1: form() and query() are reactive roots
// ---------------------------------------------------------------------------

describe("transform() - form() and query() as reactive roots", () => {
  it("{f.name.error} is wrapped in compute()", () => {
    const src = `
      const f = form({ fields: { name: { value: "" } } });
      function Foo() { return <p>{f.name.error}</p>; }
    `;
    const { code, hasComputeWraps } = transform("test.tsx", src);
    expect(code).toContain("compute(() => f.name.error)");
    expect(hasComputeWraps).toBe(true);
  });

  it("{q.loading} is wrapped in compute()", () => {
    const src = `
      const q = query(() => fetch("/x"));
      function Foo() { return <p>{q.loading}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => q.loading)");
  });

  it("{f.name.value} gets exactly one wrap and no doubled .value", () => {
    const src = `
      const f = form({ fields: { name: { value: "" } } });
      function Foo() { return <p>{f.name.value}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain("compute(() => f.name.value)");
    expect(code).not.toContain(".value.value");
    expect(code.match(/compute\(/g)?.length).toBe(1);
  });

  it("a bare form identifier gets no .value appended", () => {
    const src = `
      const f = form({ fields: { name: { value: "" } } });
      function Foo() { return <p>{f.valid ? "ok" : "no"}</p>; }
    `;
    const { code } = transform("test.tsx", src);
    expect(code).toContain('compute(() => f.valid ? "ok" : "no")');
    expect(code).not.toContain("f.value");
  });
});

// ---------------------------------------------------------------------------
// PRD-59 Task 1: recurrence guard
// ---------------------------------------------------------------------------

// Value exports of @fast/core's reactivity layer that are not factories of
// reactive values. Anything exported from ./reactivity/* and missing from both
// this list and the compiler's factory lists is a primitive the compiler cannot
// see, which is how form() and query() went unnoticed.
const NOT_FACTORIES = new Set([
  "batch",
  "bind",
  "getActiveEffect",
  "withTracking",
  "snapshot",
  "__fastDevName",
  "_installDevtools",
  "_getEventHandlerMap",
  "_nextEventId",
  "_resetEventRegistry",
  "_setSSR",
  "_readImported",
  "_unwrapImported",
]);

function reactivityValueExports(entry: string): string[] {
  const path = join(import.meta.dir, "../../core/src", entry);
  const { program } = parseSync(path, readFileSync(path, "utf8"), { sourceType: "module" });
  const names: string[] = [];
  for (const stmt of program.body) {
    if (stmt.type !== "ExportNamedDeclaration") continue;
    if (stmt.exportKind === "type") continue;
    if (!stmt.source?.value.startsWith("./reactivity/")) continue;
    for (const spec of stmt.specifiers) {
      if (spec.exportKind === "type") continue;
      if (spec.exported.type === "Identifier") names.push(spec.exported.name);
    }
  }
  return names;
}

describe("compiler factory list - recurrence guard", () => {
  it("every reactive factory exported by @fast/core is known to the compiler", () => {
    const exported = new Set([
      ...reactivityValueExports("index.ts"),
      ...reactivityValueExports("client.ts"),
    ]);
    expect(exported.size).toBeGreaterThan(0);
    const unknown = [...exported].filter(
      (name) =>
        !NOT_FACTORIES.has(name) && !SIGNAL_FACTORIES.has(name) && !STORE_FACTORIES.has(name),
    );
    expect(unknown).toEqual([]);
  });

  it("form and query are store-grouped, not signal-grouped", () => {
    expect(STORE_FACTORIES.has("form")).toBe(true);
    expect(STORE_FACTORIES.has("query")).toBe(true);
    expect(SIGNAL_FACTORIES.has("form")).toBe(false);
    expect(SIGNAL_FACTORIES.has("query")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PRD-112 Task 3: reads of imported values in JSX are reactive
// ---------------------------------------------------------------------------

describe("transform() - reads rooted at an import", () => {
  const IMPORTS = `import globalStore from "../stores/global.store";
import { nickname, config } from "./state";
import * as stores from "./stores";
`;

  function compile(jsx: string): string {
    return transform("page.tsx", `${IMPORTS}export default function P() { return ${jsx}; }`).code;
  }

  it("{globalStore.search} on a default import is read through _readImported()", () => {
    expect(compile(`<p>{globalStore.search}</p>`)).toContain(
      "<p>{_readImported(() => globalStore.search)}</p>",
    );
  });

  it("a namespace import's member chain is wrapped", () => {
    expect(compile(`<p>{stores.globalStore.items.length}</p>`)).toContain(
      "{_readImported(() => stores.globalStore.items.length)}",
    );
  });

  it("an expression over an imported member is wrapped once", () => {
    expect(compile("<p>{`for ${globalStore.search}`}</p>")).toContain(
      "{_readImported(() => `for ${globalStore.search}`)}",
    );
  });

  it("an attribute on an element reading an import is wrapped", () => {
    expect(compile(`<input placeholder={config.placeholder} />`)).toContain(
      "placeholder={_readImported(() => config.placeholder)}",
    );
  });

  it("a component prop reading an import is read through _readImported()", () => {
    expect(compile(`<List items={config.items} />`)).toContain(
      "items={_readImported(() => config.items)}",
    );
  });

  it("the helper is imported from @fast/core, and compute only when used", () => {
    const code = compile(`<p>{config.title}</p>`);
    expect(code).toContain('import { _readImported } from "@fast/core";');
    expect(code).not.toContain("compute(");
  });

  it("an expression that also reads a local store keeps compute()", () => {
    const code = transform(
      "page.tsx",
      `${IMPORTS}export default function P() { const local = store({ n: 1 }); return <p>{local.n + config.step}</p>; }`,
    ).code;
    expect(code).toContain("{compute(() => local.n + config.step)}");
    expect(code).not.toContain("_readImported");
  });

  it("a conditional over an import keeps compute(), as before PRD-112", () => {
    expect(compile(`<p>{config.show && <b>x</b>}</p>`)).toContain(
      "{compute(() => config.show && <b>x</b>)}",
    );
  });

  it("a bare imported identifier passes through for h() to read", () => {
    const code = compile(`<p>{nickname}</p>`);
    expect(code).toContain("<p>{nickname}</p>");
    expect(code).not.toContain("nickname.value");
  });

  it("an event handler on an import is left alone", () => {
    expect(compile(`<button onClick={stores.actions.go}>go</button>`)).toContain(
      "onClick={stores.actions.go}",
    );
  });

  it("a local reactive shadowing an import keeps the local rule", () => {
    const code = transform(
      "page.tsx",
      `import { nickname } from "./state";\nexport default function P() { const nickname = state(""); return <p>{nickname}</p>; }`,
    ).code;
    expect(code).toContain("{compute(() => nickname.value)}");
  });

  it("a file with no imports compiles as before", () => {
    const src = `const items = [1];\nexport default function P() { return <p>{items.length}</p>; }`;
    expect(transform("page.tsx", src).code).toBe(src);
  });

  it("a type only import is not a read", () => {
    const src = `import type { Theme } from "./t";\nimport { type Mode } from "./m";\nexport default function P(props) { return <p>{Theme.x}{Mode.y}</p>; }`;
    expect(transform("page.tsx", src).code).not.toContain("compute(");
  });
});

it("adds reactive helpers to the core import when another named import precedes it", () => {
  const { code } = transform(
    "test.tsx",
    `
    import { Widget } from "./widget";
    import { routes } from "@fast/core";
    export function Page() { return <Widget href={routes.home} />; }
  `,
  );
  expect(code).toContain('import { Widget } from "./widget"');
  expect(code).toMatch(/import \{[^}]*_readImported[^}]*\} from "@fast\/core"/);
});

it("reuses a core helper imported beside a comment with a closing brace", () => {
  const { code } = transform(
    "test.tsx",
    `
    import { state, /* } */ compute } from "@fast/core";
    const count = state(1);
    export function Page() { return <p>{count.value * 2}</p>; }
  `,
  );
  expect(code).toContain("compute(() =>");
  expect(code.match(/from "@fast\/core"/g)).toHaveLength(1);
});
