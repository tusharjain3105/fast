import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

const LOCALS = `import { compute, state, store, Show } from "@fast/core";
const a = compute(() => ({ b: 1 }));
const flag = state(true);
const fn = state(() => 1);
const s = store({ x: { y: 1 }, list: [1], run: () => 1 });
`;

const IMPORTS = `import authMode, { authPreset } from "../stores/auth.store";
import { shared } from "./shared";
`;

function local(jsx: string): string {
  return transform("page.tsx", `${LOCALS}export default function P() { return ${jsx}; }`).code;
}

function imported(jsx: string): string {
  return transform("page.tsx", `${IMPORTS}export default function P() { return ${jsx}; }`).code;
}

// ---------------------------------------------------------------------------
// PRD-114 FR1: optional chains over a local reactive root
// ---------------------------------------------------------------------------

describe("transform() — optional chains over a local reactive root", () => {
  it("{a.value?.b} is wrapped in compute()", () => {
    expect(local(`<p>{a.value?.b}</p>`)).toContain("<p>{compute(() => a.value?.b)}</p>");
  });

  it("{a?.value?.b} is wrapped with no doubled .value", () => {
    const code = local(`<p>{a?.value?.b}</p>`);
    expect(code).toContain("<p>{compute(() => a?.value?.b)}</p>");
    expect(code).not.toContain(".value.value");
  });

  it("{a?.b} on a bare signal gets .value before the chain", () => {
    expect(local(`<p>{a?.b}</p>`)).toContain("<p>{compute(() => a.value?.b)}</p>");
  });

  it("{s.x?.y} on a store is wrapped in compute()", () => {
    expect(local(`<p>{s.x?.y}</p>`)).toContain("<p>{compute(() => s.x?.y)}</p>");
  });

  it("{s.list?.[0]} on a store is wrapped in compute()", () => {
    expect(local(`<p>{s.list?.[0]}</p>`)).toContain("<p>{compute(() => s.list?.[0])}</p>");
  });

  it("{fn?.()} on a state() gets .value and is wrapped", () => {
    expect(local(`<p>{fn?.()}</p>`)).toContain("<p>{compute(() => fn.value?.())}</p>");
  });

  it("{s.run?.()} on a store member call is wrapped", () => {
    expect(local(`<p>{s.run?.()}</p>`)).toContain("<p>{compute(() => s.run?.())}</p>");
  });

  it("an element attribute with ?. is wrapped", () => {
    expect(local(`<a href={a.value?.b}>x</a>`)).toContain("href={compute(() => a.value?.b)}");
  });

  it("a component prop with ?. is wrapped", () => {
    expect(local(`<Card v={s.x?.y} />`)).toContain("v={compute(() => s.x?.y)}");
  });

  it("<Show when> with ?. is wrapped", () => {
    expect(local(`<Show when={s.x?.y}>x</Show>`)).toContain("when={compute(() => s.x?.y)}");
  });

  it("?. inside a larger expression is wrapped once", () => {
    // oxlint-disable-next-line no-template-curly-in-string -- JSX source text, not a template
    const code = local("<p>{`n: ${s.x?.y}`}</p>");
    // oxlint-disable-next-line no-template-curly-in-string -- expected output text
    expect(code).toContain("<p>{compute(() => `n: ${s.x?.y}`)}</p>");
    expect(code).not.toContain("compute(() => compute(");
  });
});

// ---------------------------------------------------------------------------
// PRD-114 FR1: optional chains over an imported root
// ---------------------------------------------------------------------------

describe("transform() — optional chains over an imported root", () => {
  it("{authPreset?.value?.heading} is wrapped in compute(), as .value on an import is", () => {
    expect(imported(`<div>{authPreset?.value?.heading}</div>`)).toContain(
      "<div>{compute(() => authPreset?.value?.heading)}</div>",
    );
  });

  it("{authPreset.value?.heading} is wrapped in compute()", () => {
    expect(imported(`<div>{authPreset.value?.heading}</div>`)).toContain(
      "<div>{compute(() => authPreset.value?.heading)}</div>",
    );
  });

  it("an attribute reading ?. on an import is wrapped", () => {
    expect(imported(`<a href={authPreset?.value?.footer.link.href}>x</a>`)).toContain(
      "href={compute(() => authPreset?.value?.footer.link.href)}",
    );
  });

  it("{shared.x?.y} is read through _readImported()", () => {
    expect(imported(`<p>{shared.x?.y}</p>`)).toContain("<p>{_readImported(() => shared.x?.y)}</p>");
  });

  it("{shared.list?.[0]} is read through _readImported()", () => {
    expect(imported(`<p>{shared.list?.[0]}</p>`)).toContain(
      "<p>{_readImported(() => shared.list?.[0])}</p>",
    );
  });

  it("{shared.run?.()} is read through _readImported()", () => {
    expect(imported(`<p>{shared.run?.()}</p>`)).toContain(
      "<p>{_readImported(() => shared.run?.())}</p>",
    );
  });

  it("a component prop reading ?. on an import is read through _readImported()", () => {
    expect(imported(`<Card v={shared.x?.y} />`)).toContain("v={_readImported(() => shared.x?.y)}");
  });
});

// ---------------------------------------------------------------------------
// PRD-114 FR2: a bare local signal tested for truthiness reads .value
// ---------------------------------------------------------------------------

describe("transform() — bare local signals inside an expression", () => {
  it("<Show when={!!a}> reads a.value", () => {
    expect(local(`<Show when={!!a}>x</Show>`)).toContain("when={compute(() => !!a.value)}");
  });

  it("{!flag} reads flag.value", () => {
    expect(local(`<p>{!flag}</p>`)).toContain("<p>{compute(() => !flag.value)}</p>");
  });

  it("an attribute {!flag} reads flag.value", () => {
    expect(local(`<button disabled={!flag}>x</button>`)).toContain(
      "disabled={compute(() => !flag.value)}",
    );
  });

  it("{!(flag)} through parentheses reads flag.value", () => {
    expect(local(`<p>{!(flag)}</p>`)).toContain("<p>{compute(() => !(flag.value))}</p>");
  });

  it("{flag && <b/>} reads flag.value", () => {
    expect(local(`<p>{flag && <b />}</p>`)).toContain("{compute(() => flag.value && <b />)}");
  });

  it("{flag ? 1 : 2} reads flag.value", () => {
    expect(local(`<p>{flag ? 1 : 2}</p>`)).toContain("{compute(() => flag.value ? 1 : 2)}");
  });

  it("{a === null} reads a.value", () => {
    expect(local(`<p>{a === null}</p>`)).toContain("{compute(() => a.value === null)}");
  });

  it("{!s.x} on a store member is wrapped", () => {
    expect(local(`<p>{!s.x}</p>`)).toContain("<p>{compute(() => !s.x)}</p>");
  });
});

// ---------------------------------------------------------------------------
// PRD-114 FR3: a bare imported value tested for truthiness is unwrapped at runtime
// ---------------------------------------------------------------------------

describe("transform() — bare imported values inside an expression", () => {
  it("<Show when={!!authPreset}> unwraps the import at runtime", () => {
    expect(imported(`<Show when={!!authPreset}>x</Show>`)).toContain(
      "when={_readImported(() => !!_unwrapImported(authPreset))}",
    );
  });

  it("{authMode && <b/>} unwraps the tested operand", () => {
    expect(imported(`<p>{authMode && <b />}</p>`)).toContain(
      "{compute(() => _unwrapImported(authMode) && <b />)}",
    );
  });

  it("{authMode ? 1 : 2} unwraps the test", () => {
    expect(imported(`<p>{authMode ? 1 : 2}</p>`)).toContain(
      "{compute(() => _unwrapImported(authMode) ? 1 : 2)}",
    );
  });

  it('{authMode === "login"} unwraps the compared operand', () => {
    expect(imported(`<p>{authMode === "login"}</p>`)).toContain(
      '{_readImported(() => _unwrapImported(authMode) === "login")}',
    );
  });

  it("{!shared.open} on an imported member is read through _readImported()", () => {
    expect(imported(`<p>{!shared.open}</p>`)).toContain(
      "<p>{_readImported(() => !shared.open)}</p>",
    );
  });

  it("the helper is imported from @fast/core", () => {
    expect(imported(`<Show when={!!authPreset}>x</Show>`)).toMatch(
      /import \{[^}]*_unwrapImported[^}]*\} from "@fast\/core"/,
    );
  });

  it("{cond && importedSignal} unwraps both operands", () => {
    expect(imported(`<p>{shared && authMode}</p>`)).toContain(
      "{compute(() => _unwrapImported(shared) && _unwrapImported(authMode))}",
    );
  });

  it("a bare imported identifier alone still passes through", () => {
    expect(imported(`<p>{authMode}</p>`)).toContain("<p>{authMode}</p>");
  });

  it("an imported argument to a call is not unwrapped", () => {
    expect(imported(`<p>{format(authMode) && 1}</p>`)).toContain(
      "{compute(() => format(authMode) && 1)}",
    );
  });
});

// ---------------------------------------------------------------------------
// PRD-114 FR4: no reactive root, no change
// ---------------------------------------------------------------------------

describe("transform() — expressions with no reactive root are unchanged", () => {
  const cases = [
    `<p>{obj?.x}</p>`,
    `<p>{obj?.x?.[0]}</p>`,
    `<p>{run?.()}</p>`,
    `<p>{!obj}</p>`,
    `<p>{!!items.length}</p>`,
    `<p>{!(obj)}</p>`,
    `<a href={obj?.href}>x</a>`,
    `<Card v={obj?.x} />`,
  ];
  for (const jsx of cases) {
    it(`${jsx} compiles byte-identically`, () => {
      const src = `const obj = { x: [1], href: "/" };\nconst items = [1];\nconst run = () => 1;\nexport default function P() { return ${jsx}; }`;
      expect(transform("page.tsx", src).code).toBe(src);
    });
  }
});
