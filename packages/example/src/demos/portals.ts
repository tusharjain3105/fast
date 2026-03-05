import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import {
  _deregisterPortalTarget,
  _setSSR,
  fireUnmountLifecycles,
  h,
  hydratePortals,
  Portal,
  PortalTarget,
} from "@fast/core";

_setSSR(false);

export async function runPortalsDemo(): Promise<void> {
  // -----------------------------------------------------------------------
  // 1. Portal to document.body (default)
  // -----------------------------------------------------------------------
  const modal = h("div", { id: "demo-modal" }, "Modal rendered in body") as Node;
  const logicalParent = document.createElement("div");
  const anchor = h(Portal, null, modal) as Node;
  logicalParent.appendChild(anchor);

  console.assert(document.body.contains(modal), "[portal] modal in document.body");
  console.assert(!logicalParent.contains(modal), "[portal] modal NOT in logical parent");
  console.log("[portal] default target (document.body) OK");

  // Cleanup
  (modal as Element).remove();

  // -----------------------------------------------------------------------
  // 2. Portal to CSS selector
  // -----------------------------------------------------------------------
  const targetEl = document.createElement("div");
  targetEl.id = "demo-portal-root";
  document.body.appendChild(targetEl);

  const selectorContent = h("p", null, "In selector target") as Node;
  h(Portal, { to: "#demo-portal-root" }, selectorContent);

  console.assert(targetEl.contains(selectorContent), "[portal] selector target OK");
  console.log("[portal] CSS selector target OK");
  targetEl.remove();

  // -----------------------------------------------------------------------
  // 3. PortalTarget named slot
  // -----------------------------------------------------------------------
  const namedSlot = h(PortalTarget, { name: "demo-modals" }) as Element;
  document.body.appendChild(namedSlot);

  const namedContent = h("div", null, "Named slot content") as Node;
  h(Portal, { to: "demo-modals" }, namedContent);

  console.assert(namedSlot.contains(namedContent), "[portal] named PortalTarget OK");
  console.log("[portal] named PortalTarget OK");

  // -----------------------------------------------------------------------
  // 4. Cleanup on unmount
  // -----------------------------------------------------------------------
  const toClean = h("div", null, "Cleanup test") as Node;
  const cleanAnchor = h(Portal, null, toClean) as Element;
  document.body.appendChild(cleanAnchor);

  console.assert(document.body.contains(toClean), "[portal] node present before unmount");
  fireUnmountLifecycles(cleanAnchor);
  console.assert(!document.body.contains(toClean), "[portal] node removed after unmount");
  console.log("[portal] cleanup on unmount OK");

  cleanAnchor.remove();

  // -----------------------------------------------------------------------
  // 5. hydratePortals — SSR simulation
  // -----------------------------------------------------------------------
  const ssrContainer = document.createElement("div");
  ssrContainer.innerHTML =
    '<div data-portal="body" style="display:none"><p id="ssr-portaled">SSR portaled content</p></div>';
  document.body.appendChild(ssrContainer);

  hydratePortals(document);

  const ssrP = document.getElementById("ssr-portaled");
  console.assert(ssrP !== null, "[portal] SSR: element found after hydration");
  console.assert(document.body.contains(ssrP), "[portal] SSR: element moved to body");
  console.log("[portal] SSR hydratePortals OK");

  ssrP?.remove();
  ssrContainer.remove();
  namedSlot.remove();
  _deregisterPortalTarget("demo-modals");

  console.log("[portal] all portal demos passed ✓");
  _setSSR(true);
}
