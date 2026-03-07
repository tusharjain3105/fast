import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { _setSSR, compute, h, state } from "@fast/core";

export function runStylePropDemo(): void {
  _setSSR(false);

  // --- object style (existing, unchanged) ---
  const objEl = h("div", { style: { color: "red", fontSize: "16px" } }) as HTMLElement;
  console.assert(objEl.style.color === "red", "[style] object style: color should be red");
  console.log(`[style] object style OK — color: ${objEl.style.color}`);

  // --- static string style (new) ---
  const strEl = h("div", { style: "color:blue;font-weight:bold" }) as HTMLElement;
  console.assert(
    strEl.getAttribute("style") === "color:blue;font-weight:bold",
    "[style] string style: getAttribute should match input",
  );
  console.log(`[style] string style OK — style attr: ${strEl.getAttribute("style")}`);

  // --- empty string style ---
  const emptyEl = h("div", { style: "" }) as HTMLElement;
  console.assert(
    emptyEl.getAttribute("style") === "",
    "[style] empty string style should produce empty attribute",
  );
  console.log("[style] empty string style OK");

  // --- reactive string style — initial render ---
  const color = state("green");
  const reactiveEl = h("div", { style: compute(() => `color:${color.value}`) }) as HTMLElement;
  console.assert(
    reactiveEl.getAttribute("style") === "color:green",
    "[style] reactive string style: initial value",
  );
  console.log(`[style] reactive string style initial OK — ${reactiveEl.getAttribute("style")}`);

  // --- reactive string style — DOM update on signal change ---
  color.value = "purple";
  console.assert(
    reactiveEl.getAttribute("style") === "color:purple",
    "[style] reactive string style: should update on signal change",
  );
  console.log(`[style] reactive string style update OK — ${reactiveEl.getAttribute("style")}`);

  // --- reactive style replaces full attribute (not merged) ---
  const s = state("color:red");
  const replaceEl = h("div", { style: compute(() => s.value) }) as HTMLElement;
  s.value = "color:blue;font-weight:bold";
  console.assert(
    replaceEl.getAttribute("style") === "color:blue;font-weight:bold",
    "[style] reactive style replaces full attribute",
  );
  console.log(`[style] reactive style replace OK — ${replaceEl.getAttribute("style")}`);

  console.log("[style] all style prop demos passed ✓");
}
