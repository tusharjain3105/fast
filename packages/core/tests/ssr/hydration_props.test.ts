import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { expect, test, describe, beforeEach, afterEach } from "bun:test";
import { h } from "../../src/dom/h";
import { state } from "../../src/reactivity/state";
import { compute } from "../../src/reactivity/compute";
import { renderToString } from "../../src/ssr/render";
import { hydrateApp } from "../../src/ssr/hydrate";
import { _setSSR, _setSSRStringMode, _setHydrating } from "../../src/reactivity/env";

describe("Hydration — reactive props", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });

  test("hydrates reactive style prop and updates on signal change", async () => {
    const color = state("red");
    
    function App() {
      return h("div", {
        id: "test-el",
        style: compute(() => ({ color: color.value }))
      }, "Hello");
    }

    // 1. SSR
    _setSSR(true);
    _setSSRStringMode(true);
    const html = await renderToString(App);
    document.getElementById("root")!.innerHTML = html;
    
    // Verify initial SSR state
    const el = document.getElementById("test-el")!;
    expect(el.style.color).toBe("red");

    // 2. Hydrate
    _setSSR(false);
    _setHydrating(false); // reset for hydrateApp call
    hydrateApp(App);

    // 3. Update signal
    color.value = "blue";
    
    // THIS IS EXPECTED TO FAIL until fixed
    expect(el.style.color).toBe("blue");
  });
});
