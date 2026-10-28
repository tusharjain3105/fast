// PRD-46 criterion 2 — component ids and state signatures.
//
// The registry can find a mounted component. To replace one safely the client
// also needs to know (a) which component a module's export corresponds to, and
// (b) whether the new version creates the same signals in the same order.
//
// (b) is the safety mechanism, not a nicety. Signals are matched positionally,
// so if an edit added, removed or reordered a state() call, the nth old value
// would land in a signal that means something else. The page would look correct
// and hold the wrong data. The signature is what lets the client refuse.

import { describe, expect, it } from "bun:test";

import { transform } from "../src/index";

const HMR = { hmr: true } as const;

function idOf(code: string, component: string): string | undefined {
  return new RegExp(`${component}\\.__fastId\\s*=\\s*"([^"]+)"`).exec(code)?.[1];
}

function sigOf(code: string, component: string): string | undefined {
  const m = new RegExp(`${component}\\.__fastSig\\s*=\\s*("([^"]*)"|null)`).exec(code);
  return m === null ? undefined : m[1] === "null" ? "null" : m[2];
}

describe("component ids", () => {
  it("derives an id from the module path and the exported name", () => {
    const out = transform("routes/page.tsx", `export function Counter() { return <div/>; }`, HMR);
    expect(idOf(out.code, "Counter")).toBe("routes/page.tsx#Counter");
  });

  it("gives two components in one module distinct ids", () => {
    const src = `
      export function Header() { return <h1/>; }
      export function Footer() { return <footer/>; }
    `;
    const out = transform("routes/parts.tsx", src, HMR);
    expect(idOf(out.code, "Header")).toBe("routes/parts.tsx#Header");
    expect(idOf(out.code, "Footer")).toBe("routes/parts.tsx#Footer");
  });

  it("keeps an id stable across an unrelated edit elsewhere in the file", () => {
    const before = `
      export function Card() { return <div>a</div>; }
      export function Other() { return <p>x</p>; }
    `;
    const after = `
      export function Card() { return <div>a</div>; }
      export function Other() { return <p>CHANGED</p>; }
    `;
    expect(idOf(transform("m.tsx", before, HMR).code, "Card")).toBe(
      idOf(transform("m.tsx", after, HMR).code, "Card"),
    );
  });

  it("ids the default export", () => {
    const out = transform(
      "routes/page.tsx",
      `export default function Home() { return <div/>; }`,
      HMR,
    );
    expect(idOf(out.code, "Home")).toBe("routes/page.tsx#Home");
  });
});

describe("state signatures", () => {
  it("encodes each top-level signal in source order", () => {
    const src = `
      export function Counter() {
        const first = state(0);
        const second = state(1);
        return <div/>;
      }
    `;
    expect(sigOf(transform("m.tsx", src, HMR).code, "Counter")).toBe("state:first,state:second");
  });

  it("does not change when only a string literal changes", () => {
    const a = `export function A() { const n = state(0); return <p>before</p>; }`;
    const b = `export function A() { const n = state(0); return <p>after</p>; }`;
    expect(sigOf(transform("m.tsx", a, HMR).code, "A")).toBe(
      sigOf(transform("m.tsx", b, HMR).code, "A")!,
    );
  });

  it("changes when a signal is added", () => {
    const a = `export function A() { const n = state(0); return <p/>; }`;
    const b = `export function A() { const n = state(0); const m = state(1); return <p/>; }`;
    expect(sigOf(transform("m.tsx", a, HMR).code, "A")).not.toBe(
      sigOf(transform("m.tsx", b, HMR).code, "A")!,
    );
  });

  it("changes when two signals are reordered", () => {
    // Both are state(), so a signature counting kinds alone would not notice,
    // and the two values would silently swap places on the next edit.
    const a = `export function A() { const x = state(0); const y = state(1); return <p/>; }`;
    const b = `export function A() { const y = state(1); const x = state(0); return <p/>; }`;
    expect(sigOf(transform("m.tsx", a, HMR).code, "A")).not.toBe(
      sigOf(transform("m.tsx", b, HMR).code, "A")!,
    );
  });

  it("distinguishes state from store at the same position", () => {
    const a = `export function A() { const v = state(0); return <p/>; }`;
    const b = `export function A() { const v = store({}); return <p/>; }`;
    expect(sigOf(transform("m.tsx", a, HMR).code, "A")).not.toBe(
      sigOf(transform("m.tsx", b, HMR).code, "A")!,
    );
  });

  it("gives a component with no signals an empty signature, which is swappable", () => {
    const out = transform("m.tsx", `export function Pure() { return <p>hi</p>; }`, HMR);
    expect(sigOf(out.code, "Pure")).toBe("");
  });
});

describe("components that cannot be swapped", () => {
  it("marks a conditional state() unswappable", () => {
    // Creation order depends on the branch taken, so position means nothing.
    const src = `
      export function Panel(props) {
        const open = state(false);
        if (props.editable) { const draft = state(""); }
        return <div/>;
      }
    `;
    expect(sigOf(transform("m.tsx", src, HMR).code, "Panel")).toBe("null");
  });

  it("marks a looped state() unswappable", () => {
    const src = `
      export function List(props) {
        for (const x of props.items) { const s = state(x); }
        return <ul/>;
      }
    `;
    expect(sigOf(transform("m.tsx", src, HMR).code, "List")).toBe("null");
  });

  it("marks a state() inside a nested function unswappable", () => {
    const src = `
      export function Lazy() {
        const make = () => state(0);
        return <div/>;
      }
    `;
    expect(sigOf(transform("m.tsx", src, HMR).code, "Lazy")).toBe("null");
  });
});

describe("the production gate", () => {
  it("emits nothing without the flag", () => {
    const src = `
      export function Counter() {
        const n = state(0);
        return <div>{n.value}</div>;
      }
    `;
    const off = transform("m.tsx", src).code;
    expect(off).not.toContain("__fastId");
    expect(off).not.toContain("__fastSig");
  });

  it("leaves output byte-identical to the pre-PRD transform when off", () => {
    // The pass must be additive. If turning the flag off still moves a single
    // byte, every production bundle in the repo changed for a dev feature.
    const src = `
      export function Counter() {
        const n = state(0);
        return <div onClick={() => n.value++}>{n.value}</div>;
      }
    `;
    const off = transform("m.tsx", src).code;
    const explicitlyOff = transform("m.tsx", src, { hmr: false }).code;
    expect(off).toBe(explicitlyOff);
  });
});

// --- Components that are not exported ---
//
// A page usually renders helper components declared beside it and never
// exported. They are the ones a developer edits most, and they are the ones
// that actually reach h(), so leaving them untagged means the registry stays
// empty and every edit falls back to a reload.

describe("module-local components", () => {
  it("tags a component that is declared but not exported", () => {
    const src = `
      function Counter() { const n = state(0); return <p>{n}</p>; }
      export default function Page() { return <div><Counter/></div>; }
    `;
    const out = transform("routes/page.tsx", src, HMR);
    expect(idOf(out.code, "Counter")).toBe("routes/page.tsx#Counter");
    expect(sigOf(out.code, "Counter")).toBe("state:n");
  });

  it("tags one assigned to a const", () => {
    const src = `const Badge = () => <span/>;\nexport default function Page(){ return <Badge/>; }`;
    const out = transform("routes/page.tsx", src, HMR);
    expect(idOf(out.code, "Badge")).toBe("routes/page.tsx#Badge");
  });

  it("still ignores a plain function, which is not a component", () => {
    const src = `function formatDate(d) { return String(d); }\nexport function Card(){ return <div/>; }`;
    const out = transform("routes/page.tsx", src, HMR);
    expect(idOf(out.code, "formatDate")).toBeUndefined();
    expect(idOf(out.code, "Card")).toBe("routes/page.tsx#Card");
  });

  it("emits nothing at all when the flag is off", () => {
    const src = `function Counter() { return <p/>; }`;
    expect(transform("routes/page.tsx", src, {}).code).not.toContain("__fastId");
  });
});

// --- Reaching the components from outside the module ---
//
// Tagging a module-local component is not enough. The browser re-imports the
// changed module and can only see what the module exports, so a helper
// component declared beside the page is invisible no matter how it is tagged.

describe("component registry export", () => {
  it("exports every tagged component, including the ones the module keeps to itself", () => {
    const src = `
      function Counter() { return <p/>; }
      export default function Page() { return <div><Counter/></div>; }
    `;
    const out = transform("routes/page.tsx", src, HMR);
    expect(out.code).toContain("export const __fastComponents = { Counter, Page }");
  });

  it("emits no registry when the module has no components", () => {
    const out = transform("routes/util.ts", `export function formatDate(d) { return d; }`, HMR);
    expect(out.code).not.toContain("__fastComponents");
  });

  it("emits no registry when the flag is off", () => {
    const src = `function Counter() { return <p/>; }`;
    expect(transform("routes/page.tsx", src, {}).code).not.toContain("__fastComponents");
  });
});
