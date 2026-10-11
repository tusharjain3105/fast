import { describe, expect, it } from "bun:test";

import {
  argsFromForm,
  edgeCases,
  emptyValue,
  fieldKind,
  type FieldValue,
  type Param,
  signatureText,
} from "../src/studio/ui/form";

const title: Param = { name: "title", type: "string", optional: false };
const done: Param = { name: "done", type: "boolean", optional: true };
const priority: Param = { name: "priority", type: "number", optional: true, defaultValue: "1" };
const filter: Param = { name: "filter", type: "{ q: string }", optional: false };

function value(over: Partial<FieldValue> = {}): FieldValue {
  return { raw: "", checked: false, missing: false, ...over };
}

// ---------------------------------------------------------------------------
// PRD-82 Task 3: form values become the arguments array
// ---------------------------------------------------------------------------
describe("argsFromForm() — typed values", () => {
  it("types each value by its parameter", () => {
    expect(
      argsFromForm(
        [title, done, priority, filter],
        [
          value({ raw: "Buy milk" }),
          value({ checked: true }),
          value({ raw: "3" }),
          value({ raw: '{"q":"m"}' }),
        ],
      ),
    ).toEqual(["Buy milk", true, 3, { q: "m" }]);
  });

  it("drops trailing parameters left out, and sends a gap in the middle as null", () => {
    expect(
      argsFromForm(
        [title, done, priority],
        [value({ raw: "a" }), value({ missing: true }), value({ missing: true })],
      ),
    ).toEqual(["a"]);
    expect(
      argsFromForm(
        [title, done, priority],
        [value({ raw: "a" }), value({ missing: true }), value({ raw: "2" })],
      ),
    ).toEqual(["a", null, 2]);
  });

  it("leaves an empty optional number out, and refuses an empty required one", () => {
    expect(argsFromForm([title, priority], [value({ raw: "a" }), value()])).toEqual(["a"]);
    const count: Param = { name: "count", type: "number", optional: false };
    expect(() => argsFromForm([count], [value()])).toThrow("count is a number");
    expect(() => argsFromForm([count], [value({ raw: "ten" })])).toThrow('"ten" is not');
  });

  it("refuses JSON that does not parse, naming the parameter", () => {
    expect(() => argsFromForm([filter], [value({ raw: "{q:" })])).toThrow("filter must be JSON");
  });
});

describe("edge cases and defaults", () => {
  it("offers type-specific edge cases, each ending with missing", () => {
    expect(edgeCases(title).map((e) => e.label)).toEqual([
      '""',
      "10 000 chars",
      "<script>",
      "missing",
    ]);
    expect(edgeCases(priority).map((e) => e.label)).toEqual(["0", "-1", "1e9", "missing"]);
    expect(edgeCases(done).map((e) => e.label)).toEqual(["missing"]);
    expect((edgeCases(title)[1]?.value.raw ?? "").length).toBe(10_000);
  });

  it("starts a field at its default", () => {
    expect(emptyValue(priority).raw).toBe("1");
    expect(
      emptyValue({ name: "s", type: "string", optional: true, defaultValue: '"hi"' }).raw,
    ).toBe("hi");
    expect(
      emptyValue({ name: "b", type: "boolean", optional: true, defaultValue: "true" }).checked,
    ).toBe(true);
  });

  it("maps types to field kinds", () => {
    expect(["string", "number", "boolean", "Date", "string[]"].map(fieldKind)).toEqual([
      "string",
      "number",
      "boolean",
      "json",
      "json",
    ]);
  });
});

describe("signatureText() — the call bar", () => {
  it("writes the signature as TypeScript would", () => {
    expect(signatureText([title, done, priority], "Promise<Todo>")).toBe(
      "(title: string, done?: boolean, priority: number) => Promise<Todo>",
    );
    expect(signatureText([{ name: "...tags", type: "string[]", optional: true }], null)).toBe(
      "(...tags: string[])",
    );
  });
});
