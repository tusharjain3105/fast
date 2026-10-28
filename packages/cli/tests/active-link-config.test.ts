import { describe, expect, it } from "bun:test";

import { ariaCurrentEnabled, ariaCurrentStatements } from "../src/active-link-config";
import { validateFastConfig } from "../src/config";

// PRD-133: routes.ariaCurrent turns automatic aria-current off, on server and client alike.
describe("routes.ariaCurrent", () => {
  it("is on by default and off only for false", () => {
    expect(ariaCurrentEnabled(undefined)).toBe(true);
    expect(ariaCurrentEnabled({ routes: {} })).toBe(true);
    expect(ariaCurrentEnabled({ routes: { ariaCurrent: true } })).toBe(true);
    expect(ariaCurrentEnabled({ routes: { ariaCurrent: false } })).toBe(false);
  });

  it("the client entry gets a statement only when it is off", () => {
    expect(ariaCurrentStatements(undefined)).toEqual([]);
    expect(ariaCurrentStatements({ routes: { ariaCurrent: false } })).toEqual([
      `import { setAriaCurrent } from "@fast/core/client";`,
      "setAriaCurrent(false);",
    ]);
  });

  it("the validator accepts a boolean and refuses anything else", () => {
    expect(validateFastConfig({ routes: { ariaCurrent: false } }, "/tmp")).toBeDefined();
    expect(() => validateFastConfig({ routes: { ariaCurrent: "no" } }, "/tmp")).toThrow(
      "routes.ariaCurrent must be true or false",
    );
  });
});
