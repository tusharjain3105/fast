import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { expect, test, describe, beforeEach } from "bun:test";
import { h } from "../../src/dom/h";
import { state } from "../../src/reactivity/state";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";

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
        background: active.value ? "yellow" : "green"
      }))
    }) as HTMLElement;

    document.getElementById("root")!.appendChild(el);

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
      style: compute(() => `color: ${color.value}`)
    }) as HTMLElement;

    expect(el.style.color).toBe("red");
    color.value = "blue";
    expect(el.style.color).toBe("blue");
  });
});
