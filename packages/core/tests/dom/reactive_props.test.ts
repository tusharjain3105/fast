import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { beforeEach, describe, expect, test } from "bun:test";

import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

describe("Client-side reactive props", () => {
  beforeEach(() => {
    _setSSR(false);
    document.body.innerHTML = '<div id="root"></div>';
  });

  test("updates style object when internal signal changes", () => {
    const active = state(false);

    // Simulating what the compiler produces
    const el = h("div", {
      id: "test-el",
      style: compute(() => ({
        color: active.value ? "red" : "blue",
        background: active.value ? "yellow" : "green",
      })),
    }) as HTMLElement;

    document.getElementById("root")?.appendChild(el);

    // Initial state
    expect(el.style.color).toBe("blue");
    expect(el.style.background).toBe("green");

    // Change signal
    active.value = true;

    // Verify update
    expect(el.style.color).toBe("red");
    expect(el.style.background).toBe("yellow");

    // Change signal back
    active.value = false;
    expect(el.style.color).toBe("blue");
    expect(el.style.background).toBe("green");
  });

  test("renders reactive style string", () => {
    const color = state("red");
    const el = h("div", {
      style: compute(() => `color: ${color.value}`),
    }) as HTMLElement;

    expect(el.style.color).toBe("red");
    color.value = "blue";
    expect(el.style.color).toBe("blue");
  });

  // ---------------------------------------------------------------------------
  // Regression: input value bound to a (possibly nested) reactive must render the
  // primitive value, never "[object Object]". Nesting happens when a reactive prop
  // is forwarded through a component: the compiler wraps `value={x.value}` at the
  // call site AND `value={props.value}` inside the component → compute(compute(...)).
  // ---------------------------------------------------------------------------
  test("input value bound to a state renders the primitive and stays reactive", () => {
    const name = state("Ada");
    const el = h("input", { type: "text", value: compute(() => name.value) }) as HTMLInputElement;

    expect(el.value).toBe("Ada");
    name.value = "Grace";
    expect(el.value).toBe("Grace");
  });

  test("input value forwarded through a component (nested reactive) is not [object Object]", () => {
    const text = state("hello");
    // Call site wraps: value={text.value} -> compute(() => text.value)
    const callSite = compute(() => text.value);
    // Inside the component, props.value IS `callSite`; the compiler wraps the
    // expression `props.value` -> compute(() => props.value), i.e. compute(() => callSite).
    // So `forwarded.value` is the inner Computed object, not a primitive.
    const forwarded = compute(() => callSite);

    const el = h("input", { type: "text", value: forwarded }) as HTMLInputElement;

    expect(el.value).toBe("hello");
    // Updates must still propagate through the innermost signal.
    text.value = "world";
    expect(el.value).toBe("world");
  });
});
