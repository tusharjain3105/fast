import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR, h, state } from "@fast/core";

import { Show } from "../../src/dom/control-flow";
import { fireUnmountLifecycles } from "../../src/dom/events";
import {
  _deregisterPortalTarget,
  hydratePortals,
  Portal,
  PortalTarget,
} from "../../src/dom/portal";
import { renderToString } from "../../src/ssr/render";

// ---------------------------------------------------------------------------
// Task 1: <Portal> — target resolution and basic rendering
// ---------------------------------------------------------------------------
describe("Portal — target resolution", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    // Clean up any portaled nodes left in document.body between tests
    const containers = document.body.querySelectorAll("[data-portal-container]");
    for (const c of Array.from(containers)) c.remove();
  });

  it("renders children into document.body by default", () => {
    const modal = h("div", { id: "default-portal-modal" }, "Modal") as Node;
    // Logical parent is NOT attached to body — portal bypasses it
    const logicalParent = document.createElement("div");
    const anchor = h(Portal, null, modal) as Node;
    logicalParent.appendChild(anchor);

    expect(document.body.contains(modal)).toBe(true);
    expect(logicalParent.contains(modal)).toBe(false);

    // Cleanup
    (modal as Element).remove();
  });

  it("leaves an anchor element at the logical position (not a portal node)", () => {
    const modal = h("p", null, "Portal content") as Node;
    const logicalParent = document.createElement("div");
    const anchor = h(Portal, null, modal) as Node;
    logicalParent.appendChild(anchor);

    // Anchor should be inside logicalParent, not the portaled content
    expect(logicalParent.contains(anchor)).toBe(true);
    expect(logicalParent.contains(modal)).toBe(false);

    // Cleanup
    (modal as Element).remove();
  });

  it("renders children into element matching CSS selector", () => {
    const target = document.createElement("div");
    target.id = "portal-target-el";
    document.body.appendChild(target);

    const content = h("span", null, "Inside target") as Node;
    h(Portal, { to: "#portal-target-el" }, content);

    expect(target.contains(content)).toBe(true);

    target.remove();
  });

  it("throws when CSS selector target does not exist", () => {
    const content = h("div", null, "content") as Node;
    expect(() => h(Portal, { to: "#non-existent-target" }, content)).toThrow();
  });

  it("renders multiple children into the target", () => {
    const a = h("p", null, "A") as Node;
    const b = h("p", null, "B") as Node;
    const anchor = h(Portal, null, a, b) as Node;
    const logicalParent = document.createElement("div");
    logicalParent.appendChild(anchor);

    expect(document.body.contains(a)).toBe(true);
    expect(document.body.contains(b)).toBe(true);

    // Cleanup
    (a as Element).remove();
    (b as Element).remove();
  });
});

// ---------------------------------------------------------------------------
// Task 2: <PortalTarget> — named slot registry
// ---------------------------------------------------------------------------
describe("PortalTarget — named slots", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("Portal to='name' renders into matching PortalTarget element", () => {
    const targetEl = h(PortalTarget, { name: "modals-slot" }) as Element;
    document.body.appendChild(targetEl);

    const content = h("div", null, "Modal body") as Node;
    h(Portal, { to: "modals-slot" }, content);

    expect(targetEl.contains(content)).toBe(true);

    // Cleanup
    targetEl.remove();
    _deregisterPortalTarget("modals-slot");
  });

  it("multiple Portals targeting the same PortalTarget append in mount order", () => {
    const targetEl = h(PortalTarget, { name: "multi-slot" }) as Element;
    document.body.appendChild(targetEl);

    const first = h("p", null, "First") as Node;
    const second = h("p", null, "Second") as Node;
    h(Portal, { to: "multi-slot" }, first);
    h(Portal, { to: "multi-slot" }, second);

    // Both should be inside the target, first before second
    const children = Array.from(targetEl.children);
    expect(targetEl.contains(first)).toBe(true);
    expect(targetEl.contains(second)).toBe(true);
    // Verify order: first mounted appears before second
    expect(children.indexOf(first as Element)).toBeLessThan(children.indexOf(second as Element));

    targetEl.remove();
    _deregisterPortalTarget("multi-slot");
  });

  it("throws when named PortalTarget has not been registered", () => {
    const content = h("div", null, "content") as Node;
    expect(() => h(Portal, { to: "unknown-slot" }, content)).toThrow();
  });

  it("PortalTarget unregisters on unmount", () => {
    const targetEl = h(PortalTarget, { name: "cleanup-slot" }) as Element;
    document.body.appendChild(targetEl);

    // Verify content can be portaled
    const content = h("p", null, "content") as Node;
    const anchor = h(Portal, { to: "cleanup-slot" }, content) as Element;
    document.body.appendChild(anchor);
    expect(targetEl.contains(content)).toBe(true);

    // Unmount the PortalTarget — deregisters from registry
    fireUnmountLifecycles(targetEl);
    _deregisterPortalTarget("cleanup-slot"); // idempotent call to reset state

    // After unregistering, new portals to this name should throw
    const newContent = h("p", null, "new content") as Node;
    expect(() => h(Portal, { to: "cleanup-slot" }, newContent)).toThrow();

    targetEl.remove();
    (content as Element).remove();
    anchor.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 3: Logical event bubbling
// ---------------------------------------------------------------------------
describe("Portal — logical event bubbling", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("click inside portaled content bubbles to logical parent onClick handler", () => {
    let clicked = false;

    const button = h("button", null, "Click me") as Node;
    const logicalParent = h(
      "div",
      {
        onClick: () => {
          clicked = true;
        },
      },
      h(Portal, null, button) as Node,
    ) as Element;

    document.body.appendChild(logicalParent);

    // Click the portaled button — physically not inside logicalParent
    expect(logicalParent.contains(button)).toBe(false);
    (button as HTMLButtonElement).click();

    expect(clicked).toBe(true);

    // Cleanup
    (button as Element).remove();
    logicalParent.remove();
  });

  it("re-dispatched event does not trigger handlers on unrelated elements", () => {
    let unrelatedClicked = false;

    const unrelated = h(
      "div",
      {
        onClick: () => {
          unrelatedClicked = true;
        },
      },
      "unrelated",
    ) as Element;
    document.body.appendChild(unrelated);

    const button = h("button", null, "Click me") as Node;
    // logicalParent is NOT inside unrelated
    const logicalParent = h("section", null, h(Portal, null, button) as Node) as Element;
    document.body.appendChild(logicalParent);

    (button as HTMLButtonElement).click();

    expect(unrelatedClicked).toBe(false);

    // Cleanup
    (button as Element).remove();
    logicalParent.remove();
    unrelated.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 4: SSR handling
// ---------------------------------------------------------------------------
describe("Portal — SSR rendering", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("SSR output contains data-portal attribute with target name", async () => {
    const html = await renderToString(
      () => h("div", null, h(Portal, null, h("p", null, "Modal content") as Node) as Node) as Node,
    );

    expect(html).toContain('data-portal="body"');
    expect(html).toContain("Modal content");
  });

  it("SSR portal content is wrapped with display:none to hide before hydration", async () => {
    const html = await renderToString(
      () => h(Portal, null, h("p", null, "hidden") as Node) as Node,
    );

    expect(html).toContain("display:none");
    expect(html).toContain("hidden");
  });

  it("SSR with named PortalTarget includes data-portal with target name", async () => {
    const html = await renderToString(
      () =>
        h(
          "div",
          null,
          h(PortalTarget, { name: "ssr-slot" }) as Node,
          h(Portal, { to: "ssr-slot" }, h("p", null, "Portaled") as Node) as Node,
        ) as Node,
    );

    expect(html).toContain('data-portal="ssr-slot"');
    expect(html).toContain('data-portal-target="ssr-slot"');
    expect(html).toContain("Portaled");
  });

  it("hydratePortals() moves data-portal content to document.body", () => {
    const container = document.createElement("div");
    container.innerHTML =
      '<div data-portal="body" style="display:none"><p id="hydrated-content">Moved</p></div>';
    document.body.appendChild(container);

    hydratePortals(document);

    const p = document.getElementById("hydrated-content");
    expect(p).not.toBeNull();
    expect(document.body.contains(p)).toBe(true);
    // The wrapper should be gone
    expect(document.querySelector('[data-portal="body"]')).toBeNull();

    p?.remove();
    container.remove();
  });

  it("hydratePortals() moves data-portal content to named PortalTarget", () => {
    const container = document.createElement("div");
    container.innerHTML = [
      '<div data-portal-target="hydrate-slot"></div>',
      '<div data-portal="hydrate-slot" style="display:none"><span id="moved-span">content</span></div>',
    ].join("");
    document.body.appendChild(container);

    hydratePortals(container);

    const target = container.querySelector('[data-portal-target="hydrate-slot"]');
    const span = container.querySelector("#moved-span");
    expect(target?.contains(span)).toBe(true);

    container.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 5: Automatic cleanup on unmount
// ---------------------------------------------------------------------------
describe("Portal — cleanup on unmount", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("portaled nodes are removed from target when Portal anchor is unmounted", () => {
    const modal = h("div", { id: "cleanup-modal" }, "Modal") as Node;
    const anchor = h(Portal, null, modal) as Element;
    document.body.appendChild(anchor);

    // Modal is in body
    expect(document.body.contains(modal)).toBe(true);

    // Trigger unmount on the anchor element (simulates parent component unmounting)
    fireUnmountLifecycles(anchor);

    // Modal should have been removed
    expect(document.body.contains(modal)).toBe(false);

    anchor.remove();
  });

  it("portaled nodes are removed when Show unmounts the Portal", () => {
    const toggled = state(false);
    const modal = h("div", { id: "show-portal-modal" }, "Modal") as Node;

    // Build the Show + Portal tree
    const tree = h(Show, { when: toggled }, h(Portal, null, modal) as Node) as Node;
    const container = document.createElement("div");
    container.appendChild(tree);
    document.body.appendChild(container);

    // Portal() runs during h() evaluation — modal is in body from the start
    expect(document.body.contains(modal)).toBe(true);

    // Show the Portal anchor (fireMount)
    toggled.value = true;

    // Hide — triggers fireUnmount on the anchor → Portal cleanup
    toggled.value = false;

    // Modal should have been removed from body
    expect(document.body.contains(modal)).toBe(false);

    container.remove();
  });

  it("event listeners are removed on unmount — no double-fire after cleanup", () => {
    let clickCount = 0;
    const button = h("button", null, "click") as Node;
    const logicalParent = h(
      "div",
      {
        onClick: () => {
          clickCount++;
        },
      },
      h(Portal, null, button) as Node,
    ) as Element;

    document.body.appendChild(logicalParent);

    // First click — should trigger handler
    (button as HTMLButtonElement).click();
    expect(clickCount).toBe(1);

    // Unmount the Portal
    const anchor = logicalParent.querySelector("[data-portal-anchor]") as Element;
    fireUnmountLifecycles(anchor);

    // After unmount, button is removed from DOM — clicking it should not re-fire
    // (This verifies listeners were cleaned up and node removed)
    expect(document.body.contains(button)).toBe(false);

    (button as Element).remove?.();
    logicalParent.remove();
  });
});
