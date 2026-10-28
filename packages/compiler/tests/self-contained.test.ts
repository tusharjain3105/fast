import { describe, expect, it } from "bun:test";

import { selfContainedProblem } from "../src/self-contained";

// PRD-144: a preference's `apply` is copied into the head script, so it must not reach
// anything outside itself but its parameters and browser globals.

const GLOBALS = new Set(["Math", "document", "String", "undefined", "console", "window", "Object"]);

function problem(source: string): string | null {
  return selfContainedProblem(source, GLOBALS);
}

// ---------------------------------------------------------------------------
// Task 1: apply self-containment
// ---------------------------------------------------------------------------

describe("selfContainedProblem(): accepted", () => {
  it("an arrow that uses only its parameters", () => {
    expect(
      problem(
        `(value, html) => html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px")`,
      ),
    ).toBeNull();
  });

  it("a function with locals, blocks, loops, destructuring and globals", () => {
    expect(
      problem(`function (value, html) {
        const { style } = html;
        let size = Math.round(value * 16);
        for (let i = 0; i < 2; i++) { const twice = i * 2; size += twice; }
        try { style.setProperty("--x", String(size)); } catch (error) { console.error(error); }
        var later = function inner(n) { return inner.length + n; };
        function helper(x = size) { return x; }
        label: for (const key in style) { if (key) break label; }
        return [later(1), helper(), { size, [value]: undefined }, document.title];
      }`),
    ).toBeNull();
  });

  it("member names and object keys are not variables", () => {
    expect(problem(`(value, html) => ({ outer: html.outer, value }).outer`)).toBeNull();
  });
});

describe("selfContainedProblem(): accepted, scopes", () => {
  it("a let declared in a switch case", () => {
    expect(
      problem(
        `(value) => { switch (value) { case "a": let x = 1; return x; default: { const y = 2; return y; } } }`,
      ),
    ).toBeNull();
  });
});

describe("selfContainedProblem(): refused, holes", () => {
  it("this", () => {
    expect(problem(`function (value) { return this.size; }`)).toContain("this");
    expect(problem(`(value) => this`)).toContain("this");
  });

  it("an outer name in a catch clause's destructuring default", () => {
    expect(problem(`(value) => { try { value(); } catch ({ m = zz }) { return m; } }`)).toContain(
      '"zz"',
    );
  });

  it("code from strings: eval, Function and constructor, through any object", () => {
    expect(problem(`(value) => window.eval(value)`)).toContain("eval");
    expect(problem(`(value) => new window.Function(value)`)).toContain("Function");
    expect(problem(`(value) => Object.constructor("return 1")()`)).toContain("constructor");
    expect(problem(`(value, html) => html["constructor"]`)).toContain("constructor");
    expect(problem(`(value, html) => html.style.constructor`)).toContain("constructor");
    expect(problem(`(value) => ({ eval: 1 }).eval`)).toContain("eval");
  });

  it("a key on window or document computed at run time", () => {
    expect(problem(`(value) => window[value]`)).toContain("computed");
  });
});

describe("selfContainedProblem(): refused", () => {
  it("a variable from outside: names it", () => {
    expect(problem(`(value, html) => html.style.setProperty("--h", heights[value])`)).toContain(
      '"heights"',
    );
  });

  it("an outer name used where a block-scoped local of that name is out of scope", () => {
    expect(problem(`(value) => { { const size = 1; } return size; }`)).toContain('"size"');
  });

  it("an assignment to an outer variable", () => {
    expect(problem(`(value) => { applied = value; }`)).toContain('"applied"');
  });

  it("a global not on the list", () => {
    expect(problem(`(value) => fetch("/log?" + value)`)).toContain('"fetch"');
    expect(problem(`(value) => eval(value)`)).toContain('"eval"');
  });

  it("import(), async and generator functions", () => {
    expect(problem(`(value) => import("./x")`)).toContain("import()");
    expect(problem(`async (value) => value`)).toContain("async");
    expect(problem(`function* (value) { yield value; }`)).toContain("generator");
  });

  it("source that is not a function", () => {
    expect(problem(`42`)).toContain("function");
    expect(problem(`(value) => {`)).toContain("parse");
  });
});

describe("selfContainedProblem(): refused, the second review's bypasses", () => {
  it("a computed key on an alias of window, and a computed destructuring key", () => {
    expect(problem(`(value) => { const w = window; return w["ev" + "al"]; }`)).toContain(
      "computed",
    );
    expect(problem(`(value) => { const { ["ev" + "al"]: run } = window; return run; }`)).toContain(
      "computed",
    );
  });

  it("Object.getOwnPropertyDescriptor(window, 'eval')", () => {
    expect(problem(`(value) => Object.getOwnPropertyDescriptor(window, "eval")`)).toContain(
      "getOwnPropertyDescriptor",
    );
  });

  it("a concatenated or template-literal key to constructor", () => {
    expect(problem(`(value) => [].filter["con" + "structor"]`)).toContain("computed");
    expect(problem("(value) => [].filter[`constructor`]")).toContain("computed");
  });

  it("timers and the network: window.setTimeout(string), fetch", () => {
    expect(problem(`(value) => window.setTimeout("alert(1)")`)).toContain("setTimeout");
    expect(problem(`(value) => window.fetch("/x")`)).toContain("fetch");
    expect(problem(`(value) => fetch("/x")`)).toContain("fetch");
  });

  it("writing markup: document.write, createElement, innerHTML", () => {
    expect(problem(`(value) => document.write(value)`)).toContain("write");
    expect(problem(`(value) => document.createElement("script")`)).toContain("createElement");
    expect(problem(`(value, html) => { html.innerHTML = value; }`)).toContain("innerHTML");
    expect(problem(`(value) => { const { write } = document; return write; }`)).toContain(
      '"write"',
    );
  });

  it("the rest of the listed names", () => {
    for (const name of [
      "setInterval",
      "XMLHttpRequest",
      "writeln",
      "outerHTML",
      "insertAdjacentHTML",
      "srcdoc",
      "defineProperty",
      "__proto__",
      "prototype",
    ]) {
      expect([name, problem(`(value, html) => html.${name}`)]).toEqual([
        name,
        expect.stringContaining(name),
      ]);
    }
  });
});

describe("selfContainedProblem(): accepted, a numeric key", () => {
  it("an index into an array", () => {
    expect(problem(`(value) => { const parts = [1, 2]; return parts[0] + parts[1]; }`)).toBeNull();
  });
});
