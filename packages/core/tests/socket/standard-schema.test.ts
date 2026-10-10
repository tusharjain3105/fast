import { describe, expect, it } from "bun:test";

import { type StandardSchemaV1, validateStandard } from "../../src/socket/standard-schema";

const text: StandardSchemaV1<{ text: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate(value) {
      const candidate = (value as { text?: unknown } | null)?.text;
      return typeof candidate === "string"
        ? { value: { text: candidate } }
        : { issues: [{ message: "text must be a string" }] };
    },
  },
};

const slow: StandardSchemaV1<number> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: async (value) =>
      typeof value === "number" ? { value } : { issues: [{ message: "not a number" }] },
  },
};

describe("validateStandard() - Standard Schema", () => {
  it("returns the schema's output for a valid value", async () => {
    expect(await validateStandard(text, { text: "hi" })).toEqual({
      ok: true,
      value: { text: "hi" },
    });
  });

  it("returns issue messages for an invalid value", async () => {
    expect(await validateStandard(text, { text: 1 })).toEqual({
      ok: false,
      issues: ["text must be a string"],
    });
  });

  it("awaits an async validator", async () => {
    expect(await validateStandard(slow, 3)).toEqual({ ok: true, value: 3 });
    expect(await validateStandard(slow, "3")).toEqual({ ok: false, issues: ["not a number"] });
  });
});
