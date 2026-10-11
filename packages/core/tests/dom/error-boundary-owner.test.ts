import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { transform } from "@fast/compiler";

import { _setSSR } from "../../src/reactivity/env";

// PRD-95 Task 2, second review follow-up: what is on screen after mount stays
// owned, and a compute's owner covers its own run, not every subscriber of it.

const compiledDir = join(import.meta.dir, ".compiled-error-boundary-owner");
let moduleCount = 0;

interface Controls {
  Page: () => Node;
  set: (name: string, value: unknown) => void;
  calls: () => number;
  resubscribe: () => void;
}

async function compile(source: string): Promise<Controls> {
  mkdirSync(compiledDir, { recursive: true });
  const file = join(compiledDir, `page-${moduleCount++}.tsx`);
  writeFileSync(file, transform(file, source).code);
  return (await import(file)) as Controls;
}

afterAll(() => rmSync(compiledDir, { recursive: true, force: true }));

function testId(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

const pageSource = `
import { compute, ErrorBoundary, state } from "@fast/core";

const s = {
  cond: state(true),
  cbad: state(0),
  flag: state(false),
  wbad: state(1),
  counted: state(0),
  resub: state(0),
};
let xCount = 0;
let shared = null;
let counter = 0;
let unsubscribeFirst = () => {};
let subscribeCounted = () => () => {};
export function set(name, value) { s[name].value = value; }
export function calls() { return counter; }
export function resubscribe() { s.resub.value++; }

function X() {
  // Each X throws only for its own number, so the test can target the one on screen.
  const me = ++xCount;
  s.cbad.subscribe((v) => {
    if (v === me) throw new Error("x " + me + " broke");
  });
  return <i data-testid="x">x</i>;
}

function Producer() {
  shared = compute(() => s.flag.value);
  return <i data-testid="producer">producer</i>;
}

function Widget() {
  const text = compute(() => {
    if (s.wbad.value < 0) throw new Error("widget broke");
    return "widget";
  });
  return <b data-testid="widget">{text}</b>;
}

function Counted() {
  const cb = () => { counter++; };
  subscribeCounted = () => s.counted.subscribe(cb);
  unsubscribeFirst = subscribeCounted();
  // Runs under this boundary's owner, so each re-subscribe is a guarded one.
  s.resub.subscribe(() => {
    unsubscribeFirst();
    subscribeCounted();
    unsubscribeFirst();
    subscribeCounted();
  });
  return <i>counted</i>;
}

export function Page() {
  const tree = (
    <div>
      <ErrorBoundary fallback={(err) => <p data-testid="x-fallback">{err.message}</p>}>
        <div>{s.cond.value && <X />}</div>
      </ErrorBoundary>
      <ErrorBoundary fallback={(err) => <p data-testid="producer-fallback">{err.message}</p>}>
        <Producer />
      </ErrorBoundary>
      <div data-testid="mount-target"></div>
      <ErrorBoundary fallback={<p>never</p>}>
        <Counted />
      </ErrorBoundary>
    </div>
  );
  // Outside every boundary: mounts a widget when the compute from boundary A turns true.
  shared.subscribe((on) => {
    if (on) tree.querySelector('[data-testid="mount-target"]').appendChild(<Widget />);
  });
  return tree;
}
`;

// ---------------------------------------------------------------------------
// Task 2: ownership after mount
// ---------------------------------------------------------------------------
describe("ErrorBoundary() — ownership after mount", () => {
  let page: Controls;

  beforeEach(async () => {
    _setSSR(false);
    page = await compile(pageSource);
    document.body.appendChild(page.Page());
  });
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a widget built by a compute on first mount — its later throw is caught", () => {
    expect(testId("x")).not.toBeNull();
    expect(() => page.set("cbad", 1)).not.toThrow();
    expect(testId("x-fallback")?.textContent).toBe("x 1 broke");
  });

  it("a subscriber outside every boundary of a compute from A — does not run under A", () => {
    page.set("flag", true);
    expect(testId("widget")?.textContent).toBe("widget");
    expect(() => page.set("wbad", -1)).toThrow("widget broke");
    expect(testId("producer-fallback")).toBeNull();
    expect(testId("producer")).not.toBeNull();
  });

  it("an old unsubscribe called again after re-subscribing — keeps subscribe-once", () => {
    page.resubscribe();
    page.set("counted", 1);
    expect(page.calls()).toBe(1);
  });
});
