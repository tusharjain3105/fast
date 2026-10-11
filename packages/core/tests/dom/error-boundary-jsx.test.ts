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
      <ErrorBoundary fallback={renderErr}>
        <Risky />
      </ErrorBoundary>
      <ErrorBoundary fallback={labelled("call")}>
        <Risky />
      </ErrorBoundary>
      <ErrorBoundary fallback={<p>never</p>}>{() => <b data-testid="fn-child">fn</b>}</ErrorBoundary>
      <ErrorBoundary fallback={<p data-testid="fn-child-fallback">fn caught</p>}>
        {() => <Risky />}
      </ErrorBoundary>
      <button data-testid="inc" onClick={() => count.value++}>{count.value}</button>
    </div>
  );
}

function renderErr(err) {
  return <p data-testid="ident-fallback">ident: {err.message}</p>;
}

function labelled(label) {
  return (err) => <p data-testid="call-fallback">{label}: {err.message}</p>;
}
`;

async function compilePage(source: string = pageSource): Promise<CompiledPage> {
  mkdirSync(compiledDir, { recursive: true });
  const file = join(compiledDir, `page-${moduleCount++}.tsx`);
  writeFileSync(file, transform(file, source).code);
  return (await import(file)) as CompiledPage;
}

function expectEveryForm(): void {
  expect(testId("fallback")?.textContent).toBe("Caught: widget broke");
  expect(testId("plain-fallback")?.textContent).toBe("Plain");
  // The sibling built before the throw is dropped, not left half-rendered.
  expect(testId("before")).toBeNull();
  expect(testId("safe")?.textContent).toBe("safe");
  expect(testId("ident-fallback")?.textContent).toBe("ident: widget broke");
  expect(testId("call-fallback")?.textContent).toBe("call: widget broke");
  expect(testId("fn-child")?.textContent).toBe("fn");
  expect(testId("fn-child-fallback")?.textContent).toBe("fn caught");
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

  it("every fallback and children form renders as written", async () => {
    const { Page } = await compilePage();
    document.body.appendChild(Page());
    expectEveryForm();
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
    expect(html).not.toContain("=>");
    document.body.innerHTML = html;
    expectEveryForm();
  });

  it("SSR DOM mode — renders the fallback node", async () => {
    const { Page } = await compilePage();
    _setSSR(true);
    document.body.appendChild(Page());
    expectEveryForm();
  });
});

// ---------------------------------------------------------------------------
// Task 1: hydration
// ---------------------------------------------------------------------------
async function serverRender(Page: () => Node): Promise<void> {
  _setSSR(true);
  const html = await renderToString(Page);
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${html}</div>`;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("ErrorBoundary() — compiled JSX, hydration", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("hydrates over the server fallback without throwing, and events still bind", async () => {
    const { Page, clicks } = await compilePage();
    await serverRender(Page);

    expect(() => hydrateApp(Page as never)).not.toThrow();
    expectEveryForm();

    (testId("inc") as HTMLElement).click();
    expect(clicks()).toBe(1);
    expect(testId("inc")?.textContent).toBe("1");
  });
});

// ---------------------------------------------------------------------------
// Task 1: hydration when the server and the client disagree
// ---------------------------------------------------------------------------
const flags = globalThis as { __ebThrow?: boolean };

const mismatchSource = `
import { ErrorBoundary, Show, state } from "@fast/core";

const count = state(0);
export function clicks() { return count.value; }

function Flaky() {
  if (globalThis.__ebThrow) throw new Error("flaky");
  return <b data-testid="flaky">flaky ok</b>;
}

export function Page() {
  return (
    <div>
      <ErrorBoundary
        fallback={(err) => (
          <p data-testid="fallback">
            fb: {err.message}
            <button data-testid="fb-inc" onClick={() => count.value++}>+</button>
          </p>
        )}
      >
        <Flaky />
        <Show when={count}><i data-testid="inner-show">inner</i></Show>
        <button data-testid="inner-inc" onClick={() => count.value++}>{count.value}</button>
      </ErrorBoundary>
      <Show when={count}><u data-testid="after-show">after</u></Show>
      <button data-testid="after-inc" onClick={() => count.value++}>{count.value}</button>
    </div>
  );
}
`;

describe("ErrorBoundary() — hydration mismatch", () => {
  const warn = console.warn;
  let warnings: string[] = [];

  beforeEach(() => {
    _setSSR(false);
    warnings = [];
    console.warn = (...args: unknown[]): void => {
      warnings.push(args.join(" "));
    };
  });
  afterEach(() => {
    console.warn = warn;
    flags.__ebThrow = undefined;
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("server threw, client would not — adopts the server fallback, ids after it stay aligned", async () => {
    const { Page, clicks } = await compilePage(mismatchSource);
    flags.__ebThrow = true;
    await serverRender(Page);
    flags.__ebThrow = false;

    hydrateApp(Page as never);
    await flush();
    expect(testId("fallback")?.textContent).toContain("fb: flaky");
    expect(testId("flaky")).toBeNull();

    // The fallback's own handler is bound to the server node.
    (testId("fb-inc") as HTMLElement).click();
    expect(clicks()).toBe(1);
    // A later sibling's text, handler and <Show> still line up with the server.
    expect(testId("after-inc")?.textContent).toBe("1");
    expect(testId("after-show")).not.toBeNull();
    (testId("after-inc") as HTMLElement).click();
    expect(clicks()).toBe(2);
    expect(testId("after-inc")?.textContent).toBe("2");
  });

  it("client threw, server did not — swaps to the fallback with a warning, siblings stay live", async () => {
    const { Page, clicks } = await compilePage(mismatchSource);
    flags.__ebThrow = false;
    await serverRender(Page);
    expect(testId("flaky")).not.toBeNull();
    flags.__ebThrow = true;

    expect(() => hydrateApp(Page as never)).not.toThrow();
    await flush();
    expect(testId("fallback")?.textContent).toContain("fb: flaky");
    expect(testId("flaky")).toBeNull();
    expect(testId("inner-inc")).toBeNull();
    expect(warnings.some((w) => w.includes("ErrorBoundary"))).toBe(true);

    (testId("after-inc") as HTMLElement).click();
    expect(clicks()).toBe(1);
    expect(testId("after-inc")?.textContent).toBe("1");
    expect(testId("after-show")).not.toBeNull();
    (testId("fb-inc") as HTMLElement).click();
    expect(clicks()).toBe(2);
    expect(testId("after-inc")?.textContent).toBe("2");
  });
});
