import { describe, expect, it } from "bun:test";

import { readFlowScreens, readFlowSteps } from "../src/flow-screens";

// PRD-150 task 4 (FR7): a flow file stays on the server, but its states' screens are UI.
// The client stub imports each screen from where the flow file imported it.

describe("readFlowScreens(): screens by flow and state", () => {
  it("reads each state's screen and where it is imported from, in the flow's order", () => {
    const source = `
      import { flow } from "@fast/core/flow";
      import EmailStep from "../components/email-step";
      import { CodeStep as Code } from "../components/steps";
      export const login = flow("login", {
        initial: "identify",
        states: {
          identify: { screen: EmailStep, on: { submit: "otp" } },
          otp: { title: "Code", screen: Code },
          done: { final: true },
        },
      });
    `;
    expect(readFlowScreens("login.flow.ts", source)).toEqual({
      login: [
        { state: "identify", source: "../components/email-step", imported: "default" },
        { state: "otp", source: "../components/steps", imported: "CodeStep" },
      ],
    });
  });

  it("quoted state names and several flows in one file", () => {
    const source = `
      import { A, B } from "./screens";
      const one = flow("one", { initial: "a", states: { "a": { screen: A } } });
      export const two = flow("two", { initial: "b", states: { b: { screen: B } } });
    `;
    expect(readFlowScreens("x.flow.ts", source)).toEqual({
      one: [{ state: "a", source: "./screens", imported: "A" }],
      two: [{ state: "b", source: "./screens", imported: "B" }],
    });
  });

  it("a screen defined in the flow file, or inline, is refused with the fix", () => {
    const local = `
      function Mine() { return null; }
      export const f = flow("f", { initial: "a", states: { a: { screen: Mine } } });
    `;
    expect(() => readFlowScreens("f.flow.ts", local)).toThrow(/import it from another file/);
    const inline = `export const f = flow("f", { initial: "a", states: { a: { screen: () => null } } });`;
    expect(() => readFlowScreens("f.flow.ts", inline)).toThrow(/import it from another file/);
  });

  it("a file without screens has none", () => {
    expect(
      readFlowScreens(
        "f.flow.ts",
        `export const f = flow("f", { initial: "a", states: { a: {} } });`,
      ),
    ).toEqual({});
  });
});

describe("readFlowSteps(): the step paths of flows with urls: true", () => {
  it("the states of each flow that sets urls: true, built-in ones too, and nothing for others", () => {
    const source = `
      export const a = flow("a", { urls: true, initial: "x", states: { x: {}, "y": {} } });
      export const b = flow("b", { initial: "z", states: { z: {} } });
      export const c = flow("c", { urls: false, initial: "w", states: { w: {} } });
    `;
    expect(readFlowSteps("f.flow.ts", source)).toEqual({
      steps: ["x", "y", "cancelled"],
      problem: null,
    });
    const idle = source.replace("urls: true,", 'urls: true, idle: "1h",');
    expect(readFlowSteps("f.flow.ts", idle).steps).toEqual(["x", "y", "expired", "cancelled"]);
    expect(readFlowSteps("g.flow.ts", source.replace("urls: true", "urls: false"))).toEqual({
      steps: [],
      problem: null,
    });
  });

  it("steps it cannot read are a problem, never a guess", () => {
    const cases = [
      "export const = ;",
      `const more = { b: {} };
       export const a = flow("a", { urls: true, initial: "x", states: { x: {}, ...more } });`,
      `const states = { x: {} };
       export const a = flow("a", { urls: true, initial: "x", states });`,
      `import { flow as define } from "@fast/core/flow";
       export const a = define("a", { urls: true, initial: "x", states: { x: {} } });`,
    ];
    for (const source of cases) {
      const read = readFlowSteps("a.flow.ts", source);
      expect(read.steps).toEqual([]);
      expect(read.problem).toEqual(expect.any(String));
    }
  });
});
