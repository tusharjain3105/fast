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
