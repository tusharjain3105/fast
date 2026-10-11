import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterAll, afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { transform } from "@fast/compiler";

import { _setSSR } from "../../src/reactivity/env";

// PRD-95 Task 2, review follow-up. Content a boundary no longer shows (a hidden
// branch, a removed row, a fallback thrown away by reset) must not swap anything
// when its computes throw later, and a boundary's owner must not leak into
// subtrees built outside it.

const compiledDir = join(import.meta.dir, ".compiled-error-boundary-retired");
let moduleCount = 0;

interface Controls {
  Page: () => Node;
  set: (name: string, value: unknown) => void;
  calls: () => number;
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

function click(id: string): void {
  (testId(id) as HTMLElement).click();
}

const pageSource = `
import { compute, ErrorBoundary, For, form, Match, Show, state, Switch } from "@fast/core";

const s = {
  showVisible: state(true),
  showBad: state(1),
  rows: state([1, 2, 3]),
  poison: state(0),
  switchCase: state("a"),
  switchBad: state(1),
  condVisible: state(true),
  condBad: state(1),
  fbBad: state(1),
  resetBad: state(1),
  trigger: state(0),
  other: state(false),
  boom: state(1),
  twice: state(0),
  renderBad: state(1),
  sharedBad: state(1),
};
let shared = null;
let twiceCalls = 0;
export function set(name, value) { s[name].value = value; }
export function calls() { return twiceCalls; }

function Bomb(props) {
  const source = s[props.src];
  const text = compute(() => {
    if (source.value < 0) throw new Error(props.src + " broke");
    return props.label;
  });
  return <b data-testid={props.label}>{text}</b>;
}

function Row(props) {
  const text = compute(() => {
    if (s.poison.value === props.id) throw new Error("row " + props.id + " broke");
    return "row " + props.id;
  });
  return <span data-testid={"row-" + props.id}>{text}</span>;
}

function Leaker() {
  // Inside boundary "leak": writes a signal a Show outside every boundary reads.
  s.trigger.subscribe(() => { s.other.value = true; });
  return <i data-testid="leaker">leaker</i>;
}

function Producer() {
  shared = compute(() => {
    if (s.sharedBad.value < 0) throw new Error("shared broke");
    return "shared ok";
  });
  return <i data-testid="producer">producer</i>;
}

function Consumer() {
  return <b data-testid="consumer">{shared}</b>;
}

function Twice() {
  const cb = () => { twiceCalls++; };
  s.twice.subscribe(cb);
  s.twice.subscribe(cb);
  return <i>twice</i>;
}

function RenderHook() {
  return (
    <p
      data-testid="render-hook"
      onRender={() => { if (s.renderBad.value < 0) throw new Error("onRender broke"); }}
    >
      {s.renderBad.value}
    </p>
  );
}

function Validated() {
  const f = form({
    fields: {
      name: {
        value: "",
        validateOn: "change",
        validate: (v) => { if (v === "bad") throw new Error("validator broke"); return null; },
      },
    },
  });
  return (
    <div>
      <input data-testid="validated" bind:value={f.name} />
      <button data-testid="validated-set" onClick={() => { f.name.value = "bad"; }}>set</button>
    </div>
  );
}

export function Page() {
  return (
    <div>
      <ErrorBoundary fallback={(err) => <p data-testid="show-fallback">{err.message}</p>}>
        <i data-testid="show-healthy">healthy</i>
        <Show when={s.showVisible}>
          <Bomb src="showBad" label="show-bomb" />
        </Show>
      </ErrorBoundary>

      <ErrorBoundary fallback={(err) => <p data-testid="for-fallback">{err.message}</p>}>
        <ul>
          <For each={s.rows}>{(id) => <li key={id}><Row id={id} /></li>}</For>
        </ul>
      </ErrorBoundary>

      <ErrorBoundary fallback={(err) => <p data-testid="switch-fallback">{err.message}</p>}>
        <Switch>
          <Match when={compute(() => s.switchCase.value === "a")}>
            <Bomb src="switchBad" label="switch-bomb" />
          </Match>
          <Match when={compute(() => s.switchCase.value === "b")}>
            <i data-testid="switch-b">b</i>
          </Match>
        </Switch>
      </ErrorBoundary>

      <ErrorBoundary fallback={(err) => <p data-testid="cond-fallback">{err.message}</p>}>
        {s.condVisible.value && <Bomb src="condBad" label="cond-bomb" />}
        <i data-testid="cond-healthy">healthy</i>
      </ErrorBoundary>

      <ErrorBoundary fallback={(err) => <p data-testid="reset-outer-fallback">outer: {err.message}</p>}>
        <ErrorBoundary
          fallback={(err, reset) => (
            <p data-testid="reset-fallback">
              {err.message}
              <Bomb src="fbBad" label="fb-bomb" />
              <button data-testid="reset" onClick={reset}>retry</button>
            </p>
          )}
        >
          <Bomb src="resetBad" label="reset-bomb" />
        </ErrorBoundary>
      </ErrorBoundary>

      <ErrorBoundary fallback={(err) => <p data-testid="leak-fallback">{err.message}</p>}>
        <Leaker />
      </ErrorBoundary>
      <Show when={s.other}>
        <Bomb src="boom" label="outside-bomb" />
      </Show>

      <ErrorBoundary fallback={(err) => <p data-testid="producer-fallback">{err.message}</p>}>
        <Producer />
      </ErrorBoundary>
      <ErrorBoundary fallback={(err) => <p data-testid="consumer-fallback">{err.message}</p>}>
        <Consumer />
      </ErrorBoundary>

      <ErrorBoundary fallback={<p>never</p>}>
        <Twice />
      </ErrorBoundary>

      <ErrorBoundary fallback={(err) => <p data-testid="render-fallback">{err.message}</p>}>
        <RenderHook />
      </ErrorBoundary>

      <ErrorBoundary fallback={(err) => <p data-testid="validator-fallback">{err.message}</p>}>
        <Validated />
      </ErrorBoundary>
    </div>
  );
}
`;

// ---------------------------------------------------------------------------
// Task 2: retired content is disposed
// ---------------------------------------------------------------------------
describe("ErrorBoundary() — retired content", () => {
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

  it("a hidden Show branch that throws later — swaps nothing and does not reach the write", () => {
    page.set("showVisible", false);
    expect(testId("show-bomb")).toBeNull();
    expect(() => page.set("showBad", -1)).not.toThrow();
    expect(testId("show-fallback")).toBeNull();
    expect(testId("show-healthy")).not.toBeNull();
  });

  it("a shown Show branch built after mount — is still caught", () => {
    page.set("showVisible", false);
    page.set("showVisible", true);
    page.set("showBad", -1);
    expect(testId("show-fallback")?.textContent).toBe("showBad broke");
  });

  it("a removed For row that throws later — swaps nothing, a live row still does", () => {
    page.set("rows", [1, 3]);
    expect(testId("row-2")).toBeNull();
    expect(() => page.set("poison", 2)).not.toThrow();
    expect(testId("for-fallback")).toBeNull();
    expect(testId("row-1")?.textContent).toBe("row 1");

    page.set("poison", 3);
    expect(testId("for-fallback")?.textContent).toBe("row 3 broke");
  });

  it("an inactive Switch case that throws later — swaps nothing", () => {
    page.set("switchCase", "b");
    expect(() => page.set("switchBad", -1)).not.toThrow();
    expect(testId("switch-fallback")).toBeNull();
    expect(testId("switch-b")).not.toBeNull();
  });

  it("a hidden conditional branch that throws later — swaps nothing", () => {
    page.set("condVisible", false);
    expect(() => page.set("condBad", -1)).not.toThrow();
    expect(testId("cond-fallback")).toBeNull();
    expect(testId("cond-healthy")).not.toBeNull();
  });

  it("a fallback discarded by reset() that throws later — swaps neither boundary", () => {
    page.set("resetBad", -1);
    expect(testId("reset-fallback")).not.toBeNull();
    page.set("resetBad", 1);
    click("reset");
    expect(testId("reset-bomb")?.textContent).toBe("reset-bomb");

    expect(() => page.set("fbBad", -1)).not.toThrow();
    expect(testId("reset-outer-fallback")).toBeNull();
    expect(testId("reset-fallback")).toBeNull();
    expect(testId("reset-bomb")?.textContent).toBe("reset-bomb");
  });
});

// ---------------------------------------------------------------------------
// Task 2: the owner does not leak
// ---------------------------------------------------------------------------
describe("ErrorBoundary() — owner scope", () => {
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

  it("a Show outside every boundary, built from a callback inside one — is not owned by it", () => {
    page.set("trigger", 1);
    expect(testId("outside-bomb")).not.toBeNull();
    expect(() => page.set("boom", -1)).toThrow("boom broke");
    expect(testId("leak-fallback")).toBeNull();
    expect(testId("leaker")).not.toBeNull();
  });

  it("a compute created in boundary A and shown in B — is caught by A", () => {
    expect(testId("consumer")?.textContent).toBe("shared ok");
    page.set("sharedBad", -1);
    expect(testId("producer-fallback")?.textContent).toBe("shared broke");
    expect(testId("consumer-fallback")).toBeNull();
  });

  it("the same callback subscribed twice inside a boundary — runs once per write", () => {
    page.set("twice", 1);
    expect(page.calls()).toBe(1);
  });

  it("an onRender throw — is caught", () => {
    page.set("renderBad", -1);
    expect(testId("render-fallback")?.textContent).toBe("onRender broke");
  });

  it("a form validator throw — is caught", () => {
    click("validated-set");
    expect(testId("validator-fallback")?.textContent).toBe("validator broke");
  });
});
