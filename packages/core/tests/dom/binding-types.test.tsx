import { describe, expect, it } from "bun:test";

import { form } from "../../src/reactivity/form";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";
import { searchParam } from "../../src/router/search-param";

// ---------------------------------------------------------------------------
// PRD-59 Task 5: bind:value and bind:checked typecheck in user .tsx
// These functions are never rendered; tsc --noEmit (bun run check) is the test.
// The types accept a store member's plain value, so a literal or a bind: on the
// wrong element is not a type error; the compiler rejects both instead.
// ---------------------------------------------------------------------------

function accepted(): unknown[] {
  const name = state("");
  const done = state(false);
  const age = state<number | null>(null);
  const picked = state<string[]>([]);
  const f = form({ fields: { name: { value: "" } } });
  const draft = store({ handle: "", done: false });
  return [
    <input bind:value={name} />,
    <input type="number" bind:value={age} />,
    <input type="checkbox" bind:checked={done} />,
    <input bind:value={f.name} />,
    <input
      bind:value={{
        get value() {
          return draft.handle;
        },
        set value(v: string) {
          draft.handle = v;
        },
      }}
    />,
    <input bind:value={draft.handle} />,
    <input type="checkbox" bind:checked={draft.done} />,
    <textarea bind:value={name} />,
    <select multiple bind:value={picked} />,
    <input value={name} />,
    <input bind:value={searchParam("q")} />,
    <input type="number" bind:value={searchParam("page", { default: 1 })} />,
    <select multiple bind:value={searchParam.array("tag")} />,
  ];
}

function rejected(): unknown[] {
  return [
    // @ts-expect-error - a number is not a textarea's value
    <textarea bind:value={state(1)} />,
  ];
}

describe("JSX types - bind:", () => {
  it("the typed fixtures exist for tsc to check", () => {
    expect(typeof accepted).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
