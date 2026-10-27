import { describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import {
  checkStandard,
  type StandardSchemaV1,
  validateStandard,
} from "../../src/socket/standard-schema";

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

// ---------------------------------------------------------------------------
// PRD-145 task 1: checkStandard(), the one validation path, with issue paths
// ---------------------------------------------------------------------------

const zodRiff = z.object({ title: z.string().min(1), tags: z.array(z.string()) });
const valibotRiff = v.object({
  title: v.pipe(v.string(), v.minLength(1)),
  tags: v.array(v.string()),
});
const arkRiff = type({ title: "string > 0", tags: "string[]" });

const LIBRARIES = [
  ["Zod 4", zodRiff],
  ["Valibot", valibotRiff],
  ["ArkType", arkRiff],
] as const;

describe("checkStandard(): Zod 4, Valibot and ArkType through one adapter", () => {
  for (const [name, schema] of LIBRARIES) {
    it(`${name}: a valid value answers the schema's output`, async () => {
      // ArkType keeps undeclared keys by default; Zod and Valibot drop them.
      const expected: unknown =
        name === "ArkType" ? { title: "a", tags: ["x"], extra: 1 } : { title: "a", tags: ["x"] };
      const result = await checkStandard(schema, { title: "a", tags: ["x"], extra: 1 });
      expect(result).toEqual({ ok: true, value: expected } as typeof result);
    });

    it(`${name}: an issue's path is plain keys and indexes`, async () => {
      const result = await checkStandard(schema, { title: "a", tags: ["x", 2] });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.map((issue) => issue.path)).toEqual([["tags", 1]]);
      expect(typeof result.issues[0]?.message).toBe("string");
    });

    it(`${name}: a prefix is put ahead of every path`, async () => {
      const result = await checkStandard(schema, { title: "", tags: [] }, ["body"]);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.map((issue) => issue.path)).toEqual([["body", "title"]]);
    });
  }

  it("an issue with no path answers the prefix alone", async () => {
    const result = await checkStandard(text, 1, ["query"]);
    expect(result).toEqual({
      ok: false,
      issues: [{ path: ["query"], message: "text must be a string" }],
    });
  });

  it("validateStandard() still answers the messages alone", async () => {
    const result = await validateStandard(zodRiff, { title: "", tags: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues).toHaveLength(1);
  });
});
