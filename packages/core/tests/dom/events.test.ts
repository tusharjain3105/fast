import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  fireMountLifecycles,
  fireUnmountLifecycles,
  LIFECYCLE_EVENTS,
  makeGuardedUpdate,
  NON_BUBBLING_EVENTS,
  normalizeEventName,
  registerEvent,
  registerLifecycle,
  unregisterEvent,
} from "../../src/dom/events";
import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

// All DOM tests run in browser mode.
_setSSR(false);

// ---------------------------------------------------------------------------
// Helper: mount a node into a live document container.
// ---------------------------------------------------------------------------
function mount(node: Node): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.appendChild(node);
  return container;
}

function cleanup(container: HTMLElement): void {
  container.remove();
}

// ---------------------------------------------------------------------------
// PRD Item 1: Root-level event delegation
// ---------------------------------------------------------------------------
describe("event delegation — single document listener dispatches to multiple elements", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("a single document listener handles clicks on multiple elements, each calling their own handler", () => {
    const log: string[] = [];
    const btnA = document.createElement("button");
    const btnB = document.createElement("button");

    registerEvent(btnA, "click", () => log.push("A"));
    registerEvent(btnB, "click", () => log.push("B"));

    const container = mount(btnA);
    container.appendChild(btnB);

    btnA.click();
    btnB.click();

    expect(log).toEqual(["A", "B"]);
    cleanup(container);
  });

  it("unregisterEvent removes handler — clicks no longer fire", () => {
    let count = 0;
    const btn = document.createElement("button");
    registerEvent(btn, "click", () => count++);

    const container = mount(btn);
    btn.click();
    expect(count).toBe(1);

    unregisterEvent(btn, "click");
    btn.click();
    expect(count).toBe(1);
    cleanup(container);
  });

  it("composedPath() walk finds correct handler on nested elements", () => {
    const log: string[] = [];
    const outer = document.createElement("div");
    const inner = document.createElement("span");
    outer.appendChild(inner);

    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(inner, "click", () => log.push("inner"));

    const container = mount(outer);

    // Click the inner span — inner's handler runs first, then it bubbles to outer
    inner.click();
    expect(log).toEqual(["inner", "outer"]);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 2: Event name normalization
// ---------------------------------------------------------------------------
describe("event name normalization — camelCase and native casing", () => {
  it("normalizeEventName('onClick') → 'click'", () => {
    expect(normalizeEventName("onClick")).toBe("click");
  });

  it("normalizeEventName('onMouseEnter') → 'mouseenter'", () => {
    expect(normalizeEventName("onMouseEnter")).toBe("mouseenter");
  });

  it("normalizeEventName('onclick') → 'click' (native case)", () => {
    expect(normalizeEventName("onclick")).toBe("click");
  });

  it("normalizeEventName('onInput') → 'input'", () => {
    expect(normalizeEventName("onInput")).toBe("input");
  });

  it("both onClick and onclick props in h() register under the same 'click' delegation entry", () => {
    const logA: string[] = [];
    const logB: string[] = [];

    // Both camelCase and native case register via the same delegation path.
    // Use registerEvent directly to verify they normalise to the same type.
    const elA = document.createElement("button");
    const elB = document.createElement("button");

    // Simulate what h() does: normaliseEventName then registerEvent
    registerEvent(elA, normalizeEventName("onClick"), () => logA.push("clicked"));
    registerEvent(elB, normalizeEventName("onclick"), () => logB.push("clicked"));

    const container = mount(elA);
    container.appendChild(elB);

    elA.dispatchEvent(new Event("click", { bubbles: true }));
    elB.dispatchEvent(new Event("click", { bubbles: true }));

    expect(logA).toEqual(["clicked"]);
    expect(logB).toEqual(["clicked"]);
    cleanup(container);
  });

  it("non-bubbling events (focus, blur) are attached directly with addEventListener, not delegated", () => {
    let focusFired = false;
    const input = document.createElement("input");

    // Register focus directly — this proves registerEvent attaches directly
    // for non-bubbling events rather than delegating at document root.
    registerEvent(input, "focus", () => {
      focusFired = true;
    });

    const container = mount(input);

    // Dispatch a FocusEvent — since focus is non-bubbling, delegation would
    // NOT catch it. If the handler fires, it was attached directly.
    input.dispatchEvent(new FocusEvent("focus"));
    expect(focusFired).toBe(true);
    cleanup(container);
  });

  it("NON_BUBBLING_EVENTS set contains expected event types", () => {
    expect(NON_BUBBLING_EVENTS.has("focus")).toBe(true);
    expect(NON_BUBBLING_EVENTS.has("blur")).toBe(true);
    expect(NON_BUBBLING_EVENTS.has("mouseenter")).toBe(true);
    expect(NON_BUBBLING_EVENTS.has("mouseleave")).toBe(true);
    expect(NON_BUBBLING_EVENTS.has("scroll")).toBe(true);
    // "click" should NOT be in the non-bubbling set
    expect(NON_BUBBLING_EVENTS.has("click")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 3: Lifecycle events (onMount, onUnmount)
// ---------------------------------------------------------------------------
describe("lifecycle events — onMount fires after DOM insertion", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("onMount fires after the element is queryable via document.querySelector", () => {
    let wasConnected = false;
    const el = h("div", {
      id: "mount-test",
      onMount: () => {
        wasConnected = document.querySelector("#mount-test") !== null;
      },
    }) as HTMLElement;

    const container = mount(el);
    fireMountLifecycles(el);

    expect(wasConnected).toBe(true);
    cleanup(container);
  });

  it("onUnmount fires before the element is detached — element.isConnected is true", () => {
    let wasConnectedDuringUnmount = false;
    const el = h("div", {
      onUnmount: () => {
        wasConnectedDuringUnmount = el.isConnected;
      },
    }) as HTMLElement;

    const container = mount(el);
    // Fire unmount before removal
    fireUnmountLifecycles(el);
    expect(wasConnectedDuringUnmount).toBe(true);

    el.remove();
    cleanup(container);
  });

  it("onMount fires in bottom-up order — children before parents", () => {
    const order: string[] = [];

    const child = h("span", {
      onMount: () => order.push("child"),
    }) as HTMLElement;
    const parent = h(
      "div",
      {
        onMount: () => order.push("parent"),
      },
      child,
    ) as HTMLElement;

    const container = mount(parent);
    fireMountLifecycles(parent);

    expect(order).toEqual(["child", "parent"]);
    cleanup(container);
  });

  it("onUnmount fires in bottom-up order — children before parents", () => {
    const order: string[] = [];

    const child = h("span", {
      onUnmount: () => order.push("child"),
    }) as HTMLElement;
    const parent = h(
      "div",
      {
        onUnmount: () => order.push("parent"),
      },
      child,
    ) as HTMLElement;

    const container = mount(parent);
    fireUnmountLifecycles(parent);

    expect(order).toEqual(["child", "parent"]);
    cleanup(container);
  });

  it("LIFECYCLE_EVENTS set contains expected names", () => {
    expect(LIFECYCLE_EVENTS.has("mount")).toBe(true);
    expect(LIFECYCLE_EVENTS.has("unmount")).toBe(true);
    expect(LIFECYCLE_EVENTS.has("render")).toBe(true);
    expect(LIFECYCLE_EVENTS.has("beforerender")).toBe(true);
    // "click" should NOT be a lifecycle event
    expect(LIFECYCLE_EVENTS.has("click")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 4: onRender / onBeforeRender — guarded DOM patch
// ---------------------------------------------------------------------------
describe("onRender / onBeforeRender — guarded DOM patch", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("onBeforeRender returning false prevents the DOM from being updated", () => {
    const el = document.createElement("div");
    el.textContent = "original";

    // Register an onBeforeRender that cancels the update
    registerLifecycle(el, "beforerender", () => false);

    const update = makeGuardedUpdate(el, () => {
      el.textContent = "updated";
    });

    update();
    expect(el.textContent).toBe("original");
  });

  it("onBeforeRender returning undefined (void) allows the update", () => {
    const el = document.createElement("div");
    el.textContent = "original";

    registerLifecycle(el, "beforerender", () => {
      // returning void — should NOT cancel the update
    });

    const update = makeGuardedUpdate(el, () => {
      el.textContent = "updated";
    });

    update();
    expect(el.textContent).toBe("updated");
  });

  it("onRender receives updated DOM state — textContent reflects new value", () => {
    const el = document.createElement("div");
    el.textContent = "original";

    let capturedContent = "";
    registerLifecycle(el, "render", () => {
      capturedContent = el.textContent ?? "";
    });

    const update = makeGuardedUpdate(el, () => {
      el.textContent = "updated";
    });

    update();
    expect(capturedContent).toBe("updated");
  });

  it("onBeforeRender + onRender work together — both fire in correct order", () => {
    const el = document.createElement("div");
    el.textContent = "start";
    const log: string[] = [];

    registerLifecycle(el, "beforerender", () => {
      log.push("before");
      // allow update (return void)
    });
    registerLifecycle(el, "render", () => {
      log.push("after");
    });

    const update = makeGuardedUpdate(el, () => {
      el.textContent = "end";
      log.push("patch");
    });

    update();
    expect(log).toEqual(["before", "patch", "after"]);
    expect(el.textContent).toBe("end");
  });

  it("reactive compute child update is guarded by onBeforeRender on parent", () => {
    const s = state("hello");
    const el = h(
      "div",
      {
        onBeforeRender: () => false,
      },
      compute(() => s.value),
    ) as HTMLElement;

    expect(el.textContent).toBe("hello");

    // Update should be blocked by onBeforeRender returning false
    s.value = "world";
    expect(el.textContent).toBe("hello");
  });

  it("reactive compute child update calls onRender after DOM patch", () => {
    let renderCount = 0;
    const s = state("hello");
    const el = h(
      "div",
      {
        onRender: () => {
          renderCount++;
        },
      },
      compute(() => s.value),
    ) as HTMLElement;

    expect(el.textContent).toBe("hello");

    s.value = "world";
    expect(el.textContent).toBe("world");
    expect(renderCount).toBeGreaterThanOrEqual(1);
  });

  it("makeGuardedUpdate with null element calls update directly", () => {
    let called = false;
    const update = makeGuardedUpdate(null, () => {
      called = true;
    });
    update();
    expect(called).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// PRD-96 Task 1: handlers know their element
// ---------------------------------------------------------------------------
describe("registerEvent() — this, the element argument and currentTarget", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("delegated handler — this and the last argument are the element", () => {
    const btn = document.createElement("button");
    const seen: { self?: unknown; el?: unknown; event?: unknown } = {};
    registerEvent(btn, "click", function (this: Element, event: Event, el: Element) {
      seen.self = this;
      seen.el = el;
      seen.event = event;
    });
    const container = mount(btn);
    btn.click();
    expect(seen.self).toBe(btn);
    expect(seen.el).toBe(btn);
    expect(seen.event).toBeInstanceOf(Event);
    cleanup(container);
  });

  it("delegated handler — event.currentTarget reads as the element during the call", () => {
    const outer = document.createElement("div");
    const inner = document.createElement("span");
    outer.appendChild(inner);
    let current: unknown = null;
    registerEvent(outer, "click", (event: Event) => {
      current = event.currentTarget;
    });
    const container = mount(outer);
    inner.click();
    expect(current).toBe(outer);
    cleanup(container);
  });

  it("delegated handler — currentTarget is restored for later document listeners", () => {
    const btn = document.createElement("button");
    registerEvent(btn, "click", () => {});
    let later: unknown = null;
    const listener = (event: Event): void => {
      later = event.currentTarget;
    };
    document.addEventListener("click", listener);
    const container = mount(btn);
    btn.click();
    expect(later).toBe(document);
    document.removeEventListener("click", listener);
    cleanup(container);
  });

  it("non-bubbling direct handler — this and the last argument are the element", () => {
    const input = document.createElement("input");
    const seen: { self?: unknown; el?: unknown; current?: unknown } = {};
    registerEvent(input, "focus", function (this: Element, event: Event, el: Element) {
      seen.self = this;
      seen.el = el;
      seen.current = event.currentTarget;
    });
    const container = mount(input);
    input.dispatchEvent(new FocusEvent("focus"));
    expect(seen.self).toBe(input);
    expect(seen.el).toBe(input);
    expect(seen.current).toBe(input);
    cleanup(container);
  });

  it("h() onClick — this and the last argument are the element", () => {
    const seen: { self?: unknown; el?: unknown } = {};
    const btn = h("button", {
      onClick(this: Element, _event: Event, el: Element) {
        seen.self = this;
        seen.el = el;
      },
    }) as HTMLButtonElement;
    const container = mount(btn);
    btn.click();
    expect(seen.self).toBe(btn);
    expect(seen.el).toBe(btn);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD-96 Task 2: delegated events bubble through every matching handler
// ---------------------------------------------------------------------------
describe("registerEvent() — delegated bubbling", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  function nest(): { outer: HTMLElement; middle: HTMLElement; inner: HTMLElement } {
    const outer = document.createElement("section");
    const middle = document.createElement("div");
    const inner = document.createElement("button");
    outer.appendChild(middle);
    middle.appendChild(inner);
    return { outer, middle, inner };
  }

  it("every nested handler runs, innermost first, each with its own element", () => {
    const { outer, middle, inner } = nest();
    const log: Array<[string, unknown, unknown]> = [];
    const record = (name: string) =>
      function (this: Element, event: Event, el: Element): void {
        log.push([name, el, event.currentTarget]);
        expect(this).toBe(el);
      };
    registerEvent(outer, "click", record("outer"));
    registerEvent(middle, "click", record("middle"));
    registerEvent(inner, "click", record("inner"));
    const container = mount(outer);
    inner.click();
    expect(log).toEqual([
      ["inner", inner, inner],
      ["middle", middle, middle],
      ["outer", outer, outer],
    ]);
    cleanup(container);
  });

  it("elements without a handler in between are skipped", () => {
    const { outer, inner } = nest();
    const log: string[] = [];
    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(inner, "click", () => log.push("inner"));
    const container = mount(outer);
    inner.click();
    expect(log).toEqual(["inner", "outer"]);
    cleanup(container);
  });

  it("stopPropagation() — stops the outer handlers", () => {
    const { outer, middle, inner } = nest();
    const log: string[] = [];
    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(middle, "click", (event: Event) => {
      log.push("middle");
      event.stopPropagation();
    });
    registerEvent(inner, "click", () => log.push("inner"));
    const container = mount(outer);
    inner.click();
    expect(log).toEqual(["inner", "middle"]);
    cleanup(container);
  });

  it("stopImmediatePropagation() — stops the outer handlers", () => {
    const { outer, middle, inner } = nest();
    const log: string[] = [];
    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(middle, "click", (event: Event) => {
      log.push("middle");
      event.stopImmediatePropagation();
    });
    registerEvent(inner, "click", () => log.push("inner"));
    const container = mount(outer);
    inner.click();
    expect(log).toEqual(["inner", "middle"]);
    cleanup(container);
  });

  it("cancelBubble = true — stops the outer handlers", () => {
    const { outer, middle, inner } = nest();
    const log: string[] = [];
    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(middle, "click", (event: Event) => {
      log.push("middle");
      // A browser sets the stop flag without calling stopPropagation(); happy-dom
      // has no cancelBubble setter, so stand the flag up directly.
      Object.defineProperty(event, "cancelBubble", { configurable: true, value: true });
    });
    registerEvent(inner, "click", () => log.push("inner"));
    const container = mount(outer);
    inner.click();
    expect(log).toEqual(["inner", "middle"]);
    cleanup(container);
  });

  it("a throwing handler is reported and the outer handlers still run", () => {
    const { outer, middle, inner } = nest();
    const log: string[] = [];
    const reported: unknown[] = [];
    const boom = new Error("boom");
    const original = globalThis.reportError;
    globalThis.reportError = (error: unknown) => reported.push(error);
    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(middle, "click", () => {
      log.push("middle");
      throw boom;
    });
    registerEvent(inner, "click", () => log.push("inner"));
    const container = mount(outer);
    try {
      inner.click();
    } finally {
      globalThis.reportError = original;
    }
    expect(log).toEqual(["inner", "middle", "outer"]);
    expect(reported).toEqual([boom]);
    cleanup(container);
  });

  it("a throwing handler falls back to console.error where reportError is missing", () => {
    const { outer, inner } = nest();
    const log: string[] = [];
    const logged: unknown[] = [];
    const boom = new Error("boom");
    const originalReport = globalThis.reportError;
    const originalError = console.error;
    Reflect.deleteProperty(globalThis, "reportError");
    console.error = (...args: unknown[]) => logged.push(...args);
    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(inner, "click", () => {
      throw boom;
    });
    const container = mount(outer);
    try {
      inner.click();
    } finally {
      globalThis.reportError = originalReport;
      console.error = originalError;
    }
    expect(log).toEqual(["outer"]);
    expect(logged).toContain(boom);
    cleanup(container);
  });

  it("stopping one event does not stop the next one", () => {
    const { outer, inner } = nest();
    const log: string[] = [];
    let stop = true;
    registerEvent(outer, "click", () => log.push("outer"));
    registerEvent(inner, "click", (event: Event) => {
      log.push("inner");
      if (stop) event.stopPropagation();
    });
    const container = mount(outer);
    inner.click();
    stop = false;
    inner.click();
    expect(log).toEqual(["inner", "inner", "outer"]);
    cleanup(container);
  });

  it("h() nested onClick — both fire", () => {
    const log: string[] = [];
    const btn = h("button", { onClick: () => log.push("button") });
    const card = h("div", { onClick: () => log.push("card") }, btn) as HTMLElement;
    const container = mount(card);
    (btn as HTMLButtonElement).click();
    expect(log).toEqual(["button", "card"]);
    cleanup(container);
  });
});
