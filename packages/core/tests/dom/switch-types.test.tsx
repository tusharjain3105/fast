import { describe, expect, it } from "bun:test";

import { Match, Switch } from "../../src/dom/control-flow";
import { state } from "../../src/reactivity/state";

// ---------------------------------------------------------------------------
// PRD-136 FR6: on and is autocomplete; is is typed against the on value.
// These functions are never rendered; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

type Status = "loading" | "error" | "timeout" | "ready";

function accepted(): unknown[] {
  const status = state<Status>("loading");
  return [
    <Switch on={status}>
      <Match<Status> is="loading">
        <i />
      </Match>
      <Match<Status> is={["error", "timeout"]}>
        <i />
      </Match>
    </Switch>,
    <Switch on={status.value}>
      <Match is="anything">
        <i />
      </Match>
    </Switch>,
    <Switch>
      <Match when={status.value === "ready"}>
        <i />
      </Match>
    </Switch>,
  ];
}

function rejected(): unknown[] {
  return [
    // @ts-expect-error - "idle" is not a Status
    <Match<Status> is="idle">
      <i />
    </Match>,
    // @ts-expect-error - "idle" is not a Status
    <Match<Status> is={["error", "idle"]}>
      <i />
    </Match>,
    // @ts-expect-error - a bare Match has no condition
    <Match>
      <i />
    </Match>,
    // @ts-expect-error - default stands alone
    <Match default is="loading">
      <i />
    </Match>,
    // @ts-expect-error - default stands alone
    <Match default when={true}>
      <i />
    </Match>,
    // @ts-expect-error - is and when do not mix
    <Match is="loading" when={true}>
      <i />
    </Match>,
    // @ts-expect-error - on is not a Match prop
    <Match on="loading">
      <i />
    </Match>,
    // @ts-expect-error - is is not a Switch prop
    <Switch is="loading">
      <i />
    </Switch>,
  ];
}

describe("Switch on / Match is: types", () => {
  it("compiles under tsc", () => {
    expect(typeof accepted).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});
