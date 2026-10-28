import { describe, expect, it } from "bun:test";

import { buildFlowModuleStub, isFlowModuleSpecifier } from "../src/flow-modules";

// PRD-150 task 1: the client build replaces a .flow.ts module with a handle per flow.

describe("isFlowModuleSpecifier()", () => {
  it("matches the .flow marker as the last segment, with or without an extension", () => {
    for (const path of ["./login.flow", "../flows/login.flow.ts", "/app/flows/a/b.flow.tsx"]) {
      expect(isFlowModuleSpecifier(path)).toBe(true);
    }
    for (const path of [
      "./overflow.ts",
      "./flow.ts",
      "./flows/index.ts",
      "./login.flow.helpers.ts",
    ]) {
      expect(isFlowModuleSpecifier(path)).toBe(false);
    }
  });
});

describe("buildFlowModuleStub()", () => {
  it("each flow export becomes flowClient(<flow name>); other exports throw on use", () => {
    const source = `import { flow } from "@fast/core/flow";
import { secret } from "../lib/secret.server";
export const HELPER = secret;
export const login = flow("login", { initial: "a", states: { a: {} } });
const onboarding = flow.steps("onboarding", {}, [() => undefined]);
export { onboarding as welcome };
export type Shape = { a: string };
export default flow("checkout", { initial: "a", states: { a: {} } });
`;
    const stub = buildFlowModuleStub(
      "flows/login.flow.ts",
      source,
      "/@fast/core/flow/client-handle.ts",
    );
    expect(stub).toContain(
      'import { flowClient, flowServerOnly } from "/@fast/core/flow/client-handle.ts";',
    );
    expect(stub).toContain('export const login = flowClient("login");');
    expect(stub).toContain('export const welcome = flowClient("onboarding");');
    expect(stub).toContain('export default flowClient("checkout");');
    expect(stub).toContain(
      'export const HELPER = flowServerOnly("flows/login.flow.ts", "HELPER");',
    );
    expect(stub).not.toContain("secret.server");
    expect(stub).not.toContain("Shape");
    expect(stub).not.toContain("states");
  });

  it("a flow whose name is not a string literal stays a throwing stand-in", () => {
    const stub = buildFlowModuleStub(
      "flows/x.flow.ts",
      `import { flow } from "@fast/core/flow";\nconst NAME = "x";\nexport const x = flow(NAME, { initial: "a", states: { a: {} } });\n`,
    );
    expect(stub).toContain('export const x = flowServerOnly("flows/x.flow.ts", "x");');
  });
});

describe("buildFlowModuleStub(): screens (PRD-150 task 4)", () => {
  it("imports each state's screen where the flow file did and hands them to flowClient", () => {
    const source = `import { flow } from "@fast/core/flow";
import EmailStep from "../components/email-step";
import { CodeStep } from "../components/steps";
import { sendCode } from "../lib/mail.server";
export const login = flow("login", {
  initial: "identify",
  effects: { sendCode },
  states: { identify: { screen: EmailStep }, otp: { screen: CodeStep }, done: { final: true } },
});
`;
    const stub = buildFlowModuleStub("flows/login.flow.ts", source);
    expect(stub).toContain('import __fastScreen0 from "../components/email-step";');
    expect(stub).toContain('import { CodeStep as __fastScreen1 } from "../components/steps";');
    expect(stub).toContain(
      'export const login = flowClient("login", { "identify": __fastScreen0, "otp": __fastScreen1 });',
    );
    expect(stub).not.toContain("mail.server");
  });

  it("an inline screen fails the build with the fix", () => {
    const source = `export const f = flow("f", { initial: "a", states: { a: { screen: () => null } } });`;
    expect(() => buildFlowModuleStub("flows/f.flow.ts", source)).toThrow(/another file/);
  });
});
