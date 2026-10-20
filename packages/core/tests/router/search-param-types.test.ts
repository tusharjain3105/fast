import { describe, expect, it } from "bun:test";

import { searchParam } from "../../src/index";

// ---------------------------------------------------------------------------
// PRD-132: searchParam() types. These functions never run; tsc --noEmit
// (bun run check) is the test.
// ---------------------------------------------------------------------------

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<T extends true>(): T | undefined {
  return undefined;
}

function typed(): unknown[] {
  const q = searchParam("q");
  const page = searchParam("page", { default: 1, parse: Number });
  const inferred = searchParam("page", { default: 1 });
  const open = searchParam("open", { default: false });
  const sort = searchParam<"asc" | "desc">("sort", { default: "asc" });
  const day = searchParam("day", { parse: (raw) => new Date(raw) });
  const tags = searchParam.array("tag");
  const ids = searchParam.array("id", { parse: Number });
  const pushed = searchParam("p", { history: "push", reload: true, debounce: 0, throttle: 100 });
  return [
    assertType<Equal<typeof q.value, string | null>>(),
    assertType<Equal<typeof page.value, number>>(),
    assertType<Equal<typeof inferred.value, number>>(),
    assertType<Equal<typeof open.value, boolean>>(),
    assertType<Equal<typeof sort.value, "asc" | "desc">>(),
    assertType<Equal<typeof day.value, Date | null>>(),
    assertType<Equal<typeof tags.value, readonly string[]>>(),
    assertType<Equal<typeof ids.value, readonly number[]>>(),
    assertType<Equal<typeof pushed.value, string | null>>(),
  ];
}

// PRD-135 Task 1: built-in parsers type the param. An object value reads deep-readonly, as state() does.
type Shape = { n: number };
type ReadShape = { readonly n: number };
const shapeSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate: (value: unknown) => ({ value: value as Shape }),
    types: undefined as { input: unknown; output: Shape } | undefined,
  },
};

function parsers(): unknown[] {
  const page = searchParam("page", { ...searchParam.int, default: 1 });
  const zoom = searchParam("zoom", searchParam.float);
  const open = searchParam("open", { ...searchParam.boolean, default: false });
  const day = searchParam("day", searchParam.date);
  const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
  const loose = searchParam("sort", searchParam.oneOf(["new", "top"] as const));
  const shape = searchParam("f", searchParam.json(shapeSchema));
  const ids = searchParam.array("id", searchParam.int);
  const sorts = searchParam.array("s", searchParam.oneOf(["a", "b"]));
  const shapes = searchParam.array("f", searchParam.json(shapeSchema));
  return [
    assertType<Equal<typeof page.value, number>>(),
    assertType<Equal<typeof zoom.value, number | null>>(),
    assertType<Equal<typeof open.value, boolean>>(),
    assertType<Equal<typeof day.value, Date | null>>(),
    assertType<Equal<typeof sort.value, "new" | "top">>(),
    assertType<Equal<typeof loose.value, "new" | "top" | null>>(),
    assertType<Equal<typeof shape.value, ReadShape | null>>(),
    assertType<Equal<typeof ids.value, readonly number[]>>(),
    assertType<Equal<typeof sorts.value, readonly ("a" | "b")[]>>(),
    assertType<Equal<typeof shapes.value, readonly ReadShape[]>>(),
  ];
}

function parserRejected(): void {
  // @ts-expect-error - an int param's default is a number
  searchParam("page", { ...searchParam.int, default: "1" });
  const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
  // @ts-expect-error - only a listed value
  sort.value = "old";
}

function rejected(): void {
  const page = searchParam("page", { default: 1 });
  const tags = searchParam.array("tag");
  // @ts-expect-error - a number param takes a number
  page.value = "2";
  // @ts-expect-error - the array is read-only; write a new one
  tags.value.push("x");
  tags.value = [...tags.value, "x"];
  // @ts-expect-error - history is replace or push
  searchParam("q", { history: "back" });
  // @ts-expect-error - throttle is milliseconds
  searchParam("q", { throttle: "fast" });
}

// PRD-135 Task 3: links are typed by the param they set.
function links(): unknown[] {
  const page = searchParam("page", { ...searchParam.int, default: 1 });
  const q = searchParam("q");
  const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
  const tags = searchParam.array("tag");
  const shape = searchParam("f", searchParam.json(shapeSchema));
  const one = page.href(2);
  const many = searchParam.href([q, "shoes"], [page, 1], [sort, "top"], [tags, ["a"]]);
  return [
    assertType<Equal<typeof one, string>>(),
    assertType<Equal<typeof many, string>>(),
    q.href(null),
    shape.href({ n: 1 }),
    shape.href(shape.value ?? { n: 0 }),
    searchParam.href(),
  ];
}

function linksRejected(): void {
  const page = searchParam("page", { ...searchParam.int, default: 1 });
  const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
  const q = searchParam("q", { default: "" });
  // @ts-expect-error - a number param links to a number
  page.href("x");
  // @ts-expect-error - only a listed value
  sort.href("old");
  // @ts-expect-error - each pair's value is checked against its own param
  searchParam.href([q, "shoes"], [page, "2"]);
  // @ts-expect-error - each pair's value is checked against its own param
  searchParam.href([page, 1], [sort, "old"]);
  // @ts-expect-error - a pair starts with a searchParam()
  searchParam.href(["page", 1]);
}

describe("searchParam(): types", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof typed).toBe("function");
    expect(typeof rejected).toBe("function");
    expect(typeof parsers).toBe("function");
    expect(typeof parserRejected).toBe("function");
    expect(typeof links).toBe("function");
    expect(typeof linksRejected).toBe("function");
  });
});
