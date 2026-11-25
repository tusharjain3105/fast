import { describe, expect, it } from "bun:test";

import { Match, Show, Switch } from "../../src/dom/control-flow";
import { compute } from "../../src/reactivity/compute";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

// ---------------------------------------------------------------------------
// <Show when> and <Match when> take any value, judged by truthiness, as the
// compiler already does at runtime. A getter is read as one. These functions are
// never rendered; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

function accepted(email: string | undefined, count: number): unknown[] {
  const loginFlow = { errors: store({ email: undefined as string | undefined }) };
  const user = state<{ name: string } | null>(null);
  const open = state(false);
  const label = compute(() => user.value?.name);
  return [
    <Show when={email}>
      <i />
    </Show>,
    <Show when={count}>
      <i />
    </Show>,
    <Show when={loginFlow.errors.email}>
      <i />
    </Show>,
    <Show when={user.value}>
      <i />
    </Show>,
    <Show when={open}>
      <i />
    </Show>,
    <Show when={label}>
      <i />
    </Show>,
    <Show when={user.value !== null} fallback={<b />}>
      <i />
    </Show>,
    <Show when={true}>
      <i />
    </Show>,
    <Show when={() => loginFlow.errors.email}>
      <i />
    </Show>,
    <Switch>
      <Match when={loginFlow.errors.email}>
        <i />
      </Match>
      <Match when={count}>
        <i />
      </Match>
      <Match when={() => user.value}>
        <i />
      </Match>
      <Match when={open}>
        <i />
      </Match>
    </Switch>,
  ];
}

function rejected(): unknown[] {
  return [
    // @ts-expect-error - Show needs a condition
    <Show>
      <i />
    </Show>,
    // @ts-expect-error - a bare Match has no condition
    <Match>
      <i />
    </Match>,
  ];
}

describe("Show / Match when: types", () => {
  it("compiles under tsc", () => {
    expect(typeof accepted).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
