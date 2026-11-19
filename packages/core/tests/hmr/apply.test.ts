// PRD-46 — turning a re-imported module into swapped components.
//
// The dev server names the modules that changed; the browser re-imports them
// and arrives here with module namespace objects. This decides which exports
// are components worth swapping, and whether the result is good enough to keep
// the page or whether it has to reload.

import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { applyHotUpdate } from "../../src/hmr/apply";
import { _resetHmrRegistry, _setHmrEnabled, getInstances } from "../../src/hmr/registry";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

beforeEach(() => {
  _setSSR(false);
  _setHmrEnabled(true);
  _resetHmrRegistry();
});

afterEach(() => {
  _setHmrEnabled(false);
  _resetHmrRegistry();
  _setSSR(true);
});

type Comp = ((props: Record<string, unknown>) => Node) & {
  __fastId?: string;
  __fastSig?: string | null;
};

function tag(fn: (props: Record<string, unknown>) => Node, id: string, sig: string | null): Comp {
  const c = fn as Comp;
  c.__fastId = id;
  c.__fastSig = sig;
  return c;
}

/** A component with one state(), rendering `label` and the count. */
function counter(label: string): Comp {
  return tag(
    () => {
      const n = state(0);
      return h(
        "div",
        null,
        compute(() => `${label}${n.value}`),
      );
    },
    "routes/counter.tsx#Counter",
    "state:n",
  );
}

function mount(component: Comp): HTMLElement {
  const host = document.createElement("main");
  document.body.appendChild(host);
  host.appendChild(h(component, null) as Node);
  return host;
}

describe("applyHotUpdate", () => {
  it("reads the compiler's registry, so module-local components are reachable", () => {
    // A helper component declared beside the page is not in the namespace
    // object. The compiler exports __fastComponents precisely so the swap can
    // still see it, and ignoring that leaves the most-edited components out.
    const host = mount(counter("a"));
    const outcome = applyHotUpdate([{ __fastComponents: { Counter: counter("b") } }]);
    expect(outcome.swapped).toBe(1);
    expect(host.textContent).toBe("b0");
  });

  it("does not swap the same component twice when it is also exported", () => {
    mount(counter("a"));
    const next = counter("b");
    const outcome = applyHotUpdate([{ default: next, __fastComponents: { Page: next } }]);
    expect(outcome.swapped).toBe(1);
  });

  it("swaps a mounted component and keeps the page", () => {
    const host = mount(counter("a"));
    const outcome = applyHotUpdate([{ Counter: counter("b") }]);
    expect(outcome.reload).toBe(false);
    expect(outcome.swapped).toBe(1);
    expect(host.textContent).toBe("b0");
  });

  it("carries the live value across, which is the whole point", () => {
    const host = mount(counter("a"));
    // Stand in for the user having clicked: move the signal off its initial value.
    const [mounted] = getInstances("routes/counter.tsx#Counter");
    (mounted.signals[0] as unknown as { value: number }).value = 7;
    expect(host.textContent).toBe("a7");

    applyHotUpdate([{ Counter: counter("b") }]);
    expect(host.textContent).toBe("b7");
  });

  it("counts the signals it carried across, for Studio's HMR message (PRD-85)", () => {
    mount(counter("a"));
    mount(counter("a"));
    const outcome = applyHotUpdate([{ Counter: counter("b") }]);
    expect(outcome).toMatchObject({ swapped: 2, kept: 2, reload: false });
  });

  it("ignores exports that are not components", () => {
    mount(counter("a"));
    const outcome = applyHotUpdate([
      { Counter: counter("b"), NOT_A_COMPONENT: 42, helper: () => 1 },
    ]);
    expect(outcome.swapped).toBe(1);
    expect(outcome.reload).toBe(false);
  });

  it("reloads when a component the update touched refuses", () => {
    mount(counter("a"));
    // The edit added a state() call, so creation order no longer lines up and
    // carrying values by position would put the old count in the new signal.
    const changed = tag(
      () => {
        const a = state(0);
        const b = state(0);
        return h(
          "div",
          null,
          compute(() => `${a.value}${b.value}`),
        );
      },
      "routes/counter.tsx#Counter",
      "state:a,state:b",
    );
    const outcome = applyHotUpdate([{ Counter: changed }]);
    expect(outcome.reload).toBe(true);
    expect(outcome.reason).toBe("signature-changed");
  });

  it("reloads when the module exports nothing swappable", () => {
    // A module of plain helpers changed. Nothing here can be swapped, and the
    // page is running the old code, so only a reload delivers the edit.
    const outcome = applyHotUpdate([{ format: (x: string) => x }]);
    expect(outcome.reload).toBe(true);
    expect(outcome.swapped).toBe(0);
  });

  it("does not reload for a component that is not on screen, as long as one swapped", () => {
    // Editing a route you are not looking at has nothing to swap, and the part
    // of the page you can see was updated.
    mount(counter("a"));
    const elsewhere = tag(() => h("div", null, "x"), "routes/other.tsx#Other", "");
    const outcome = applyHotUpdate([{ Counter: counter("b") }, { Other: elsewhere }]);
    expect(outcome.reload).toBe(false);
    expect(outcome.swapped).toBe(1);
  });

  it("reloads when the update swapped nothing at all", () => {
    // Nothing refused, nothing was mounted, and nothing changed on screen. The
    // page is still running the code that was edited away, and reporting
    // success leaves the developer looking at a stale screen that claims to be
    // up to date. A reload is the only honest answer.
    const outcome = applyHotUpdate([{ Counter: counter("b") }]);
    expect(outcome.reload).toBe(true);
    expect(outcome.swapped).toBe(0);
  });

  it("swaps across several modules in one update", () => {
    const hostA = mount(counter("a"));
    const second = tag(
      () => {
        const n = state(0);
        return h(
          "p",
          null,
          compute(() => `p${n.value}`),
        );
      },
      "routes/other.tsx#Other",
      "state:n",
    );
    const hostB = document.createElement("section");
    document.body.appendChild(hostB);
    hostB.appendChild(h(second, null) as Node);

    const secondNext = tag(
      () => {
        const n = state(0);
        return h(
          "p",
          null,
          compute(() => `q${n.value}`),
        );
      },
      "routes/other.tsx#Other",
      "state:n",
    );
    const outcome = applyHotUpdate([{ Counter: counter("b") }, { Other: secondNext }]);
    expect(outcome.swapped).toBe(2);
    expect(hostA.textContent).toBe("b0");
    expect(hostB.textContent).toBe("q0");
  });

  it("reloads rather than half-updating when one module refuses", () => {
    // One good swap and one refusal in the same update. Applying only the good
    // one leaves the page mixing code from two edits.
    mount(counter("a"));
    const broken = tag(() => h("div", null, "x"), "routes/counter.tsx#Counter", null);
    const outcome = applyHotUpdate([{ Counter: broken }]);
    expect(outcome.reload).toBe(true);
    expect(outcome.reason).toBe("unswappable");
  });
});
