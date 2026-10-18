import { describe, expect, it } from "bun:test";

import { compute } from "../../src/reactivity/compute";
import { type DeepReadonly, type State, state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

// ---------------------------------------------------------------------------
// PRD-123: a state() value is read-only; replace it, or edit in place with store()
// These functions are never run; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

type Profile = {
  user: { name: string; tags: string[] };
  list: number[];
  note?: string;
  seen: Map<string, { at: number }>;
  ids: Set<string>;
  when: Date;
  onSave: (name: string) => void;
};

function profile(): Profile {
  return {
    user: { name: "a", tags: [] },
    list: [1],
    seen: new Map(),
    ids: new Set(),
    when: new Date(0),
    onSave: () => {},
  };
}

function rejected(): void {
  const s = state(profile());
  // @ts-expect-error - a nested member is read-only
  s.value.user.name = "b";
  // @ts-expect-error - a top-level member is read-only
  s.value.list = [];
  // @ts-expect-error - an array is a ReadonlyArray: no push
  s.value.list.push(2);
  // @ts-expect-error - no index write
  s.value.list[0] = 2;
  // @ts-expect-error - a nested array is read-only too
  s.value.user.tags.splice(0, 1);
  // @ts-expect-error - delete is a write
  delete s.value.note;
  // @ts-expect-error - a Map is a ReadonlyMap: no set
  s.value.seen.set("x", { at: 1 });
  // @ts-expect-error - a Map's values are read-only
  s.value.seen.get("x")!.at = 2;
  // @ts-expect-error - a Set is a ReadonlySet: no add
  s.value.ids.add("x");
  // @ts-expect-error - peek() is read-only as well
  s.peek().user.name = "b";

  const list = state([{ done: false }]);
  // @ts-expect-error - an array state's items are read-only
  list.value[0]!.done = true;
  // @ts-expect-error - no push on an array state
  list.value.push({ done: true });
  // @ts-expect-error - no in-place sort
  list.value.sort();

  s.subscribe((v) => {
    // @ts-expect-error - a subscriber sees the read-only value
    v.user.name = "b";
  });
}

function accepted(): unknown[] {
  const s = state(profile());
  // Replacing the value is how a state() changes, from a spread of the old one.
  s.value = { ...s.value, user: { ...s.value.user, name: "b" } };
  s.value = { ...s.value, list: [...s.value.list, 2] };
  s.value = { ...s.value, list: s.value.list.filter((n) => n > 0) };
  s.value = profile();

  const list = state([{ id: 1, done: false }]);
  list.value = list.value.map((item) => (item.id === 1 ? { ...item, done: true } : item));
  list.value = [...list.value, { id: 2, done: false }];
  list.value = list.value.toSorted((a, b) => a.id - b.id);

  // Reads keep their types; Date and functions are left as they are.
  const name: string = s.value.user.name;
  const first: number | undefined = s.value.list[0];
  const time: number = s.value.when.getTime();
  s.value.onSave("x");
  const at: number | undefined = s.value.seen.get("x")?.at;
  const has: boolean = s.value.ids.has("x");
  const total = compute(() => s.value.list.reduce((a, b) => a + b, 0));

  // Primitives are unchanged.
  const count = state(0);
  count.value++;
  count.value = count.peek() + 1;

  // The off switch: a mutable value, typed as before.
  const loose = state(profile(), { readonly: false });
  loose.value.user.name = "b";
  loose.value.list.push(2);
  const mutable: Profile = loose.peek();

  // store() is the way to edit in place.
  const edited = store(profile());
  edited.user.name = "b";
  edited.list.push(2);

  const typed: State<{ n: number }> = state({ n: 1 });
  const view: DeepReadonly<{ n: number[] }> = { n: [1] };
  return [name, first, time, at, has, total, mutable, typed, view];
}

describe("state() types - read-only values", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof rejected).toBe("function");
    expect(typeof accepted).toBe("function");
  });
});
