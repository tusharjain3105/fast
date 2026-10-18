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
  const pushed = searchParam("p", { history: "push", reload: true, debounce: 0 });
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
}

describe("searchParam() — types", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof typed).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
