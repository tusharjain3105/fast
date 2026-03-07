import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { expect, test, describe, beforeEach } from "bun:test";
import { h } from "../../src/dom/h";
import { state } from "../../src/reactivity/state";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";

describe("Checkbox reactivity", () => {
  beforeEach(() => {
    _setSSR(false);
    document.body.innerHTML = '<div id="root"></div>';
  });

  test("updates checked property when signal changes", () => {
    const done = state(false);
    
    const el = h("input", {
      type: "checkbox",
      checked: compute(() => done.value)
    }) as HTMLInputElement;

    document.getElementById("root")!.appendChild(el);

    // Initial state
    expect(el.checked).toBe(false);

    // Change signal
    done.value = true;
    expect(el.checked).toBe(true);

    // Manually uncheck
    el.click(); // Should toggle to false
    expect(el.checked).toBe(false);
    
    // Changing signal should still work
    done.value = false; // already false visually
    done.value = true;
    expect(el.checked).toBe(true);
  });
});
