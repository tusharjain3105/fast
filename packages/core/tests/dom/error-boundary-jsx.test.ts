import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { transform } from "@fast/compiler";

import { _setSSR } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-95 Task 1. These tests run real JSX through the compiler, because the bug
// lived in the gap between the two: ErrorBoundary only catches what it builds
// itself, and only the compiler can hand it children it has not built yet.

const compiledDir = join(import.meta.dir, ".compiled-error-boundary");
let moduleCount = 0;

interface CompiledPage {
  Page: () => Node;
  clicks: () => number;
}

const pageSource = `
import { ErrorBoundary, state } from "@fast/core";

const count = state(0);
export function clicks() { return count.value; }

function Risky() {
  throw new Error("widget broke");
}

export function Page() {
  return (
    <div>
      <ErrorBoundary fallback={(err) => <p data-testid="fallback">Caught: {err.message}</p>}>
        <section data-testid="before">before</section>
        <Risky />
      </ErrorBoundary>
      <ErrorBoundary fallback={<p data-testid="plain-fallback">Plain</p>}>
        <Risky />
      </ErrorBoundary>
      <ErrorBoundary fallback={<p>never</p>}>
        <span data-testid="safe">safe</span>
      </ErrorBoundary>
      <button data-testid="inc" onClick={() => count.value++}>{count.value}</button>
    </div>
  );
}
`;

async function compilePage(): Promise<CompiledPage> {
  mkdirSync(compiledDir, { recursive: true });
  const file = join(compiledDir, `page-${moduleCount++}.tsx`);
  writeFileSync(file, transform(file, pageSource).code);
  return (await import(file)) as CompiledPage;
}

afterAll(() => rmSync(compiledDir, { recursive: true, force: true }));

function testId(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

// ---------------------------------------------------------------------------
// Task 1: client render
// ---------------------------------------------------------------------------
describe("ErrorBoundary() — compiled JSX, client render", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a throwing child renders the fallback with the error", async () => {
    const { Page } = await compilePage();
    document.body.appendChild(Page());
    expect(testId("fallback")?.textContent).toBe("Caught: widget broke");
    expect(testId("plain-fallback")?.textContent).toBe("Plain");
    // The sibling built before the throw is dropped, not left half-rendered.
    expect(testId("before")).toBeNull();
    expect(testId("safe")?.textContent).toBe("safe");
  });
});

// ---------------------------------------------------------------------------
// Task 1: SSR, string and DOM
// ---------------------------------------------------------------------------
describe("ErrorBoundary() — compiled JSX, SSR", () => {
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("SSR string mode — renders the fallback HTML", async () => {
    const { Page } = await compilePage();
    _setSSR(true);
    const html = await renderToString(Page);
    expect(html).toContain('data-testid="fallback"');
    expect(html).toContain("Caught: widget broke");
    expect(html).toContain('data-testid="plain-fallback"');
    expect(html).toContain('data-testid="safe"');
    expect(html).not.toContain('data-testid="before"');
  });

  it("SSR DOM mode — renders the fallback node", async () => {
    const { Page } = await compilePage();
    _setSSR(true);
    document.body.appendChild(Page());
    expect(testId("fallback")?.textContent).toBe("Caught: widget broke");
    expect(testId("plain-fallback")?.textContent).toBe("Plain");
    expect(testId("safe")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 1: hydration
// ---------------------------------------------------------------------------
describe("ErrorBoundary() — compiled JSX, hydration", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("hydrates over the server fallback without throwing, and events still bind", async () => {
    const { Page, clicks } = await compilePage();
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;

    expect(() => hydrateApp(Page as never)).not.toThrow();
    expect(testId("fallback")?.textContent).toBe("Caught: widget broke");

    (testId("inc") as HTMLElement).click();
    expect(clicks()).toBe(1);
    expect(testId("inc")?.textContent).toBe("1");
  });
});
