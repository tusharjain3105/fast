import { describe, expect, it } from "bun:test";

import * as server from "../../src/server";

describe("@fast/core/server: validation exports", () => {
  it("exports isResponseValidationError beside isValidationError", () => {
    expect(typeof server.isResponseValidationError).toBe("function");
    expect(typeof server.isValidationError).toBe("function");
  });
});
