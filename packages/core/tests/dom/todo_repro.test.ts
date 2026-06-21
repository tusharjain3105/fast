import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { beforeEach, describe, expect, test } from "bun:test";

import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

describe("Todo-like style reactivity", () => {
  beforeEach(() => {
    _setSSR(false);
    document.body.innerHTML = '<div id="root"></div>';
  });

  test("updates background/color based on filter state", () => {
    const filter = state("all");

    // Mimic the compiler output for the Todo button
    const App = () => {
      return h(
        "button",
        {
          id: "all-btn",
          style: compute(() => ({
            background: filter.value === "all" ? "#2563eb" : "white",
            color: filter.value === "all" ? "white" : "#4b5563",
          })),
        },
        compute(() => `Filter: ${filter.value}`),
      );
    };

    const el = App() as HTMLElement;
    document.getElementById("root")?.appendChild(el);

    // Initial state: 'all' is active
    expect(el.style.background).toBe("#2563eb");
    expect(el.style.color).toBe("white");
    expect(el.textContent).toBe("Filter: all");

    // Change filter to something else
    filter.value = "active";

    // Verify update: should be white/grey
    expect(el.style.background).toBe("white");
    expect(el.style.color).toBe("#4b5563");
    expect(el.textContent).toBe("Filter: active");

    // Change back to 'all'
    filter.value = "all";
    expect(el.style.background).toBe("#2563eb");
    expect(el.style.color).toBe("white");
    expect(el.textContent).toBe("Filter: all");
  });

  test("cleans up old style properties when keys change", () => {
    const active = state(false);
    const el = h("div", {
      style: compute(() => (active.value ? { color: "red" } : { background: "blue" })),
    }) as HTMLElement;

    expect(el.style.background).toBe("blue");
    expect(el.style.color).toBe("");

    active.value = true;

    // IF WE USE Object.assign, background will STILL be blue!
    expect(el.style.color).toBe("red");
    // This is the CRITICAL test:
    expect(el.style.background).toBe("");
  });
});
