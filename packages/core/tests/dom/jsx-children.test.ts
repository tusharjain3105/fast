import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { jsx, jsxDEV, jsxs } from "../../src/jsx-runtime";
import { _setHydrating, _setSSR, _setSSRStringMode } from "../../src/reactivity/env";

// `fast dev` and the server compile JSX to jsxDEV; a production client build
// compiles it to jsx/jsxs. A component must get the same `children` from all
// three, or a production page renders differently from the server and from dev.

type Factory = typeof jsx;

const RUNTIMES: [string, Factory][] = [
  ["jsx", jsx],
  ["jsxs", jsxs],
  ["jsxDEV", jsxDEV],
];

// Each case is the props object the JSX transform hands the runtime.
const CASES: [string, () => Record<string, unknown>][] = [
  ["no child", () => ({})],
  ["an undefined child", () => ({ children: undefined })],
  ["one child", () => ({ children: "a" })],
  ["many children", () => ({ children: ["a", "b"] })],
];

function childrenSeen(runtime: Factory, props: Record<string, unknown>): unknown {
  let seen: unknown = "never called";
  const Probe = (p: Record<string, unknown>): Node => {
    seen = p.children;
    return document.createTextNode("") as unknown as Node;
  };
  runtime(Probe, props);
  return seen;
}

function expectSameAsDev(): void {
  for (const [, makeProps] of CASES) {
    const dev = childrenSeen(jsxDEV, makeProps());
    for (const [, runtime] of RUNTIMES) {
      expect(childrenSeen(runtime, makeProps())).toEqual(dev);
    }
  }
}

describe("jsx(), jsxs(), jsxDEV(): a component's children, in the browser", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  for (const [label, makeProps] of CASES) {
    for (const [name, runtime] of RUNTIMES) {
      it(`${name} with ${label}: the children jsxDEV gives`, () => {
        expect(childrenSeen(runtime, makeProps())).toEqual(childrenSeen(jsxDEV, makeProps()));
      });
    }
  }

  it("no child: children is undefined, as jsxDEV has always given it", () => {
    expect(childrenSeen(jsx, {})).toBeUndefined();
  });
});

describe("jsx(), jsxs(), jsxDEV(): a component's children, while hydrating", () => {
  beforeEach(() => {
    _setSSR(false);
    _setHydrating(true);
  });
  afterEach(() => {
    _setHydrating(false);
    _setSSR(true);
  });

  it("every runtime gives every case the children jsxDEV gives", () => {
    expectSameAsDev();
  });
});

describe("jsx(), jsxs(), jsxDEV(): a component's children, on the server", () => {
  beforeEach(() => {
    _setSSR(true);
    _setSSRStringMode(true);
  });
  afterEach(() => {
    _setSSRStringMode(false);
    _setSSR(true);
  });

  it("SSR mode: every runtime gives every case the children jsxDEV gives", () => {
    expectSameAsDev();
  });
});
