import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { transform } from "@fast/compiler";

import { _setSSR } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-95 Task 2. Real compiled JSX, because what the boundary catches after mount
// depends on what the compiler wraps in compute() and what h() subscribes to.

const compiledDir = join(import.meta.dir, ".compiled-error-boundary-catches");
let moduleCount = 0;

async function compile<T>(source: string): Promise<T> {
  mkdirSync(compiledDir, { recursive: true });
  const file = join(compiledDir, `page-${moduleCount++}.tsx`);
  writeFileSync(file, transform(file, source).code);
  return (await import(file)) as T;
}

afterAll(() => rmSync(compiledDir, { recursive: true, force: true }));

function testId(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

function click(id: string): void {
  (testId(id) as HTMLElement).click();
}

interface Controls {
  Page: () => Node;
  set: (name: string, value: number) => void;
  resets: () => number;
}

// One module, several boundaries, each driven by its own signal so a test moves
// exactly one of them.
const pageSource = `
import { compute, ErrorBoundary, state } from "@fast/core";

const signals = {
  age: state(40),
  effect: state(1),
  inner: state(1),
  outer: state(1),
  resettable: state(40),
  fbInner: state(1),
  fbOuter: state(1),
};
let resetCount = 0;
export function set(name, value) { signals[name].value = value; }
export function resets() { return resetCount; }

function Age() {
  const age = signals.age;
  const label = compute(() => {
    if (age.value < 18) throw new Error("too young: " + age.value);
    return "age " + age.value;
  });
  return <p data-testid="age">{label}</p>;
}

function EffectWidget() {
  signals.effect.subscribe((n) => {
    if (n < 0) throw new Error("negative effect");
  });
  return <p data-testid="effect">effect {signals.effect.value}</p>;
}

function Strict(props) {
  const s = signals[props.name];
  const text = compute(() => {
    if (s.value < 0) throw new Error(props.name + " broke");
    return props.name + " " + s.value;
  });
  return <span data-testid={props.name}>{text}</span>;
}

function Resettable() {
  const v = signals.resettable;
  const label = compute(() => {
    if (v.value < 18) throw new Error("under 18");
    return "value " + v.value;
  });
  return <p data-testid="resettable">{label}</p>;
}

function Handler() {
  return (
    <button data-testid="handler" onClick={() => { throw new Error("handler broke"); }}>
      handler
    </button>
  );
}

export function Page() {
  return (
    <div>
      <ErrorBoundary fallback={(err) => <p data-testid="age-fallback">Caught: {err.message}</p>}>
        <Age />
      </ErrorBoundary>
      <ErrorBoundary fallback={(err) => <p data-testid="effect-fallback">{err.message}</p>}>
        <EffectWidget />
      </ErrorBoundary>
      <ErrorBoundary fallback={(err) => <p data-testid="outer-fallback">outer: {err.message}</p>}>
        <Strict name="outer" />
        <ErrorBoundary fallback={(err) => <p data-testid="inner-fallback">inner: {err.message}</p>}>
          <Strict name="inner" />
        </ErrorBoundary>
      </ErrorBoundary>
      <ErrorBoundary
        fallback={(err, reset) => (
          <p data-testid="reset-fallback">
            {err.message}
            <button data-testid="reset" onClick={() => { resetCount++; reset(); }}>retry</button>
          </p>
        )}
      >
        <Resettable />
      </ErrorBoundary>
      <ErrorBoundary fallback={(err) => <p data-testid="fb-outer-fallback">outer got: {err.message}</p>}>
        <ErrorBoundary
          fallback={(err) => {
            throw new Error("fallback broke after " + err.message);
          }}
        >
          <Strict name="fbInner" />
        </ErrorBoundary>
      </ErrorBoundary>
      <ErrorBoundary fallback={<p data-testid="handler-fallback">never</p>}>
        <Handler />
      </ErrorBoundary>
    </div>
  );
}
`;

// ---------------------------------------------------------------------------
// Task 2: errors after mount, client render
// ---------------------------------------------------------------------------
describe("ErrorBoundary() — errors after mount", () => {
  let page: Controls;

  beforeEach(async () => {
    _setSSR(false);
    page = await compile<Controls>(pageSource);
    document.body.appendChild(page.Page());
  });
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a compute throw after a state change — shows the fallback, the write does not throw", () => {
    expect(testId("age")?.textContent).toBe("age 40");
    expect(() => page.set("age", 12)).not.toThrow();
    expect(testId("age")).toBeNull();
    expect(testId("age-fallback")?.textContent).toBe("Caught: too young: 12");
  });

  it("a fallback is swapped in once — a later throw from the gone subtree is swallowed", () => {
    page.set("age", 12);
    expect(() => page.set("age", 5)).not.toThrow();
    expect(document.querySelectorAll('[data-testid="age-fallback"]').length).toBe(1);
    expect(testId("age-fallback")?.textContent).toBe("Caught: too young: 12");
  });

  it("an effect throw — shows the fallback", () => {
    expect(() => page.set("effect", -1)).not.toThrow();
    expect(testId("effect")).toBeNull();
    expect(testId("effect-fallback")?.textContent).toBe("negative effect");
  });

  it("nested boundaries — the innermost catches, the outer subtree stays", () => {
    page.set("inner", -1);
    expect(testId("inner-fallback")?.textContent).toBe("inner: inner broke");
    expect(testId("outer")?.textContent).toBe("outer 1");
    expect(testId("outer-fallback")).toBeNull();

    page.set("outer", -1);
    expect(testId("outer-fallback")?.textContent).toBe("outer: outer broke");
    expect(testId("inner-fallback")).toBeNull();
  });

  it("reset() rebuilds the children, and a second throw falls back again", () => {
    page.set("resettable", 3);
    expect(testId("reset-fallback")?.textContent).toContain("under 18");

    page.set("resettable", 30);
    click("reset");
    expect(page.resets()).toBe(1);
    expect(testId("reset-fallback")).toBeNull();
    expect(testId("resettable")?.textContent).toBe("value 30");

    page.set("resettable", 31);
    expect(testId("resettable")?.textContent).toBe("value 31");

    page.set("resettable", 2);
    expect(testId("reset-fallback")?.textContent).toContain("under 18");
  });

  it("reset() while the children still throw — shows the fallback again", () => {
    page.set("resettable", 3);
    click("reset");
    expect(testId("resettable")).toBeNull();
    expect(testId("reset-fallback")?.textContent).toContain("under 18");
  });

  it("a fallback that throws — goes to the next outer boundary", () => {
    expect(() => page.set("fbInner", -1)).not.toThrow();
    expect(testId("fb-outer-fallback")?.textContent).toBe(
      "outer got: fallback broke after fbInner broke",
    );
    expect(testId("fbInner")).toBeNull();
  });

  it("a handler throw — is not caught, the subtree stays", () => {
    // Handler errors go to reportError, which is where the browser sends them too.
    const seen: unknown[] = [];
    const report = globalThis.reportError;
    globalThis.reportError = (err: unknown): void => {
      seen.push(err);
    };
    try {
      click("handler");
    } finally {
      globalThis.reportError = report;
    }
    expect(seen.some((e) => e instanceof Error && e.message === "handler broke")).toBe(true);
    expect(testId("handler-fallback")).toBeNull();
    expect(testId("handler")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 2: errors with no boundary still reach the trigger
// ---------------------------------------------------------------------------
describe("compute() — with no boundary", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a throw outside any boundary — rethrows to the write", async () => {
    const page = await compile<{ Page: () => Node; set: (n: number) => void }>(`
      import { compute, state } from "@fast/core";
      const v = state(1);
      export function set(n) { v.value = n; }
      export function Page() {
        const label = compute(() => {
          if (v.value < 0) throw new Error("bare");
          return String(v.value);
        });
        return <p>{label}</p>;
      }
    `);
    document.body.appendChild(page.Page());
    expect(() => page.set(-1)).toThrow("bare");
  });
});

// ---------------------------------------------------------------------------
// Task 2: hydration
// ---------------------------------------------------------------------------
const flags = globalThis as { __ebCatchThrow?: boolean };

const hydrationSource = `
import { compute, ErrorBoundary, state } from "@fast/core";

const v = state(40);
export function set(n) { v.value = n; }

function Age() {
  const label = compute(() => {
    if (v.value < 18) throw new Error("too young");
    return "age " + v.value;
  });
  return <p data-testid="h-age">{label}</p>;
}

function Flaky() {
  if (globalThis.__ebCatchThrow) throw new Error("client only");
  return <b data-testid="h-flaky">ok</b>;
}

export function Page() {
  return (
    <div>
      <ErrorBoundary fallback={(err) => <p data-testid="h-age-fallback">{err.message}</p>}>
        <Age />
      </ErrorBoundary>
      <ErrorBoundary fallback={(err) => <p data-testid="h-outer-fallback">outer: {err.message}</p>}>
        <ErrorBoundary
          fallback={(err) => {
            if (globalThis.__ebCatchThrow) throw new Error("fallback broke on " + err.message);
            return <p>inner fallback</p>;
          }}
        >
          <Flaky />
        </ErrorBoundary>
      </ErrorBoundary>
    </div>
  );
}
`;

const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("ErrorBoundary() — errors after hydration", () => {
  const warn = console.warn;

  beforeEach(() => {
    _setSSR(false);
    console.warn = (): void => {};
  });
  afterEach(() => {
    console.warn = warn;
    flags.__ebCatchThrow = undefined;
    _setSSR(true);
    document.body.innerHTML = "";
  });

  async function hydrated(): Promise<{ set: (n: number) => void }> {
    const page = await compile<{ Page: () => Node; set: (n: number) => void }>(hydrationSource);
    _setSSR(true);
    const html = await renderToString(page.Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(page.Page as never);
    await flushMicrotasks();
    return page;
  }

  it("a compute throw after hydration — swaps the server subtree for the fallback", async () => {
    const page = await hydrated();
    expect(testId("h-age")?.textContent).toBe("age 40");
    expect(() => page.set(10)).not.toThrow();
    expect(testId("h-age")).toBeNull();
    expect(testId("h-age-fallback")?.textContent).toBe("too young");
  });

  it("a client-only throw whose fallback throws — goes to the next outer boundary", async () => {
    const page = await compile<{ Page: () => Node }>(hydrationSource);
    _setSSR(true);
    const html = await renderToString(page.Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    expect(testId("h-flaky")).not.toBeNull();

    flags.__ebCatchThrow = true;
    hydrateApp(page.Page as never);
    await flushMicrotasks();
    expect(testId("h-flaky")).toBeNull();
    expect(testId("h-outer-fallback")?.textContent).toBe("outer: fallback broke on client only");
  });
});
