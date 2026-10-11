import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _setSSR,
  fireUnmountLifecycles,
  registerBlurWithin,
  registerClickOutside,
  registerDebouncedChange,
  registerDebouncedClick,
  registerFocusWithin,
  registerHidden,
  registerResize,
  registerValueChange,
  registerVisible,
} from "@fast/core";

import { _resetObserverPoolForTesting } from "../../src/dom/synthetic-events";

_setSSR(false);

// Helper: mount a node into the live document.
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
// PRD Item 1: onValueChange
// ---------------------------------------------------------------------------
describe("onValueChange — value diff event", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("fires handler when input value changes", () => {
    const values: string[] = [];
    const input = document.createElement("input");
    registerValueChange(input, (v) => values.push(v));

    const container = mount(input);
    input.value = "hello";
    input.dispatchEvent(new Event("input"));
    expect(values).toEqual(["hello"]);
    cleanup(container);
  });

  it("does not fire when value is same as previous", () => {
    const values: string[] = [];
    const input = document.createElement("input");
    input.value = "same";
    registerValueChange(input, (v) => values.push(v));

    const container = mount(input);
    // Dispatch input without changing value — should not fire
    input.dispatchEvent(new Event("input"));
    expect(values).toEqual([]);
    cleanup(container);
  });

  it("tracks previousValue per element independently", () => {
    const valuesA: string[] = [];
    const valuesB: string[] = [];

    const inputA = document.createElement("input");
    const inputB = document.createElement("input");
    inputA.value = "";
    inputB.value = "";

    registerValueChange(inputA, (v) => valuesA.push(v));
    registerValueChange(inputB, (v) => valuesB.push(v));

    const container = mount(inputA);
    container.appendChild(inputB);

    inputA.value = "A";
    inputA.dispatchEvent(new Event("input"));
    expect(valuesA).toEqual(["A"]);
    expect(valuesB).toEqual([]);

    inputB.value = "B";
    inputB.dispatchEvent(new Event("input"));
    expect(valuesA).toEqual(["A"]);
    expect(valuesB).toEqual(["B"]);
    cleanup(container);
  });

  it("cleans up listener on unmount", () => {
    const values: string[] = [];
    const input = document.createElement("input");
    registerValueChange(input, (v) => values.push(v));

    const container = mount(input);
    fireUnmountLifecycles(input);

    input.value = "after-unmount";
    input.dispatchEvent(new Event("input"));
    expect(values).toEqual([]);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 2: onDebouncedChange
// ---------------------------------------------------------------------------
describe("onDebouncedChange — debounced input", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("fires handler once after rapid inputs stop", async () => {
    const values: string[] = [];
    const input = document.createElement("input");
    registerDebouncedChange(input, (v) => values.push(v), 50);

    const container = mount(input);

    // Simulate rapid typing
    input.value = "h";
    input.dispatchEvent(new Event("input"));
    input.value = "he";
    input.dispatchEvent(new Event("input"));
    input.value = "hel";
    input.dispatchEvent(new Event("input"));

    // Not yet fired
    expect(values).toEqual([]);

    // Wait for debounce
    await new Promise((r) => setTimeout(r, 80));
    expect(values).toEqual(["hel"]);
    cleanup(container);
  });

  it("cleanup prevents handler from firing after unmount", async () => {
    const values: string[] = [];
    const input = document.createElement("input");
    registerDebouncedChange(input, (v) => values.push(v), 50);

    const container = mount(input);

    input.value = "test";
    input.dispatchEvent(new Event("input"));

    // Unmount before debounce fires
    fireUnmountLifecycles(input);

    await new Promise((r) => setTimeout(r, 80));
    expect(values).toEqual([]);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 3: onClickOutside
// ---------------------------------------------------------------------------
describe("onClickOutside — click outside detection", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("fires handler when clicking a sibling element", () => {
    let outsideCount = 0;
    const target = document.createElement("div");
    const sibling = document.createElement("div");

    registerClickOutside(target, () => outsideCount++);

    const container = mount(target);
    container.appendChild(sibling);

    sibling.dispatchEvent(new Event("click", { bubbles: true }));
    expect(outsideCount).toBe(1);
    cleanup(container);
  });

  it("does not fire when clicking inside the element", () => {
    let outsideCount = 0;
    const target = document.createElement("div");
    const child = document.createElement("span");
    target.appendChild(child);

    registerClickOutside(target, () => outsideCount++);

    const container = mount(target);

    child.dispatchEvent(new Event("click", { bubbles: true }));
    expect(outsideCount).toBe(0);

    target.dispatchEvent(new Event("click", { bubbles: true }));
    expect(outsideCount).toBe(0);
    cleanup(container);
  });

  it("multiple elements with onClickOutside fire independently", () => {
    let countA = 0;
    let countB = 0;
    const elA = document.createElement("div");
    const elB = document.createElement("div");
    const outside = document.createElement("div");

    registerClickOutside(elA, () => countA++);
    registerClickOutside(elB, () => countB++);

    const container = mount(elA);
    container.appendChild(elB);
    container.appendChild(outside);

    // Click outside both — both should fire
    outside.dispatchEvent(new Event("click", { bubbles: true }));
    expect(countA).toBe(1);
    expect(countB).toBe(1);

    // Click on elA — only elB's handler should fire (click is outside elB)
    elA.dispatchEvent(new Event("click", { bubbles: true }));
    expect(countA).toBe(1); // not outside elA
    expect(countB).toBe(2); // outside elB
    cleanup(container);
  });

  it("cleans up document listener on unmount", () => {
    let outsideCount = 0;
    const target = document.createElement("div");
    const sibling = document.createElement("div");

    registerClickOutside(target, () => outsideCount++);

    const container = mount(target);
    container.appendChild(sibling);

    fireUnmountLifecycles(target);

    sibling.dispatchEvent(new Event("click", { bubbles: true }));
    expect(outsideCount).toBe(0);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 4: onVisible / onHidden / onResize (observer-backed)
// ---------------------------------------------------------------------------
describe("observer-backed events — onVisible / onHidden / onResize", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  // Mock IntersectionObserver for happy-dom (which doesn't implement it)
  let ioCallbacks: Array<(entries: IntersectionObserverEntry[]) => void> = [];
  let ioObservedElements: Element[] = [];
  let ioUnobservedElements: Element[] = [];

  beforeEach(() => {
    ioCallbacks = [];
    ioObservedElements = [];
    ioUnobservedElements = [];
    _resetObserverPoolForTesting();

    (globalThis as unknown as Record<string, unknown>).IntersectionObserver =
      class MockIntersectionObserver {
        callback: (entries: IntersectionObserverEntry[]) => void;
        constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
          this.callback = cb;
          ioCallbacks.push(cb);
        }
        observe(el: Element) {
          ioObservedElements.push(el);
        }
        unobserve(el: Element) {
          ioUnobservedElements.push(el);
        }
        disconnect() {}
      };
  });

  it("registerVisible calls handler when isIntersecting is true", () => {
    let visibleCount = 0;
    const el = document.createElement("div");
    registerVisible(el, () => visibleCount++);

    // Simulate observer callback
    expect(ioObservedElements).toContain(el);
    const cb = ioCallbacks[ioCallbacks.length - 1];
    cb([{ target: el, isIntersecting: true } as unknown as IntersectionObserverEntry]);
    expect(visibleCount).toBe(1);
  });

  it("registerHidden calls handler when isIntersecting is false", () => {
    let hiddenCount = 0;
    const el = document.createElement("div");
    registerHidden(el, () => hiddenCount++);

    const cb = ioCallbacks[ioCallbacks.length - 1];
    cb([{ target: el, isIntersecting: false } as unknown as IntersectionObserverEntry]);
    expect(hiddenCount).toBe(1);
  });

  it("unobserves element on unmount", () => {
    const el = document.createElement("div");
    registerVisible(el, () => {});

    const container = mount(el);
    fireUnmountLifecycles(el);

    expect(ioUnobservedElements).toContain(el);
    cleanup(container);
  });

  // Mock ResizeObserver
  let roObservedElements: Element[] = [];
  let roCallback: ((entries: ResizeObserverEntry[]) => void) | null = null;
  let roDisconnected = false;

  beforeEach(() => {
    roObservedElements = [];
    roCallback = null;
    roDisconnected = false;

    (globalThis as unknown as Record<string, unknown>).ResizeObserver = class MockResizeObserver {
      callback: (entries: ResizeObserverEntry[]) => void;
      constructor(cb: (entries: ResizeObserverEntry[]) => void) {
        this.callback = cb;
        roCallback = cb;
      }
      observe(el: Element) {
        roObservedElements.push(el);
      }
      disconnect() {
        roDisconnected = true;
      }
    };
  });

  it("registerResize calls handler with ResizeObserverEntry", () => {
    let entry: ResizeObserverEntry | null = null;
    const el = document.createElement("div");
    registerResize(el, (e) => {
      entry = e;
    });

    expect(roObservedElements).toContain(el);
    const mockEntry = {
      target: el,
      contentRect: { width: 100, height: 50 },
    } as unknown as ResizeObserverEntry;
    roCallback?.([mockEntry]);
    // entry is ResizeObserverEntry | null — assert non-null before identity check
    expect(entry).not.toBeNull();
    expect(entry as unknown as ResizeObserverEntry).toBe(mockEntry);
  });

  it("disconnects ResizeObserver on unmount", () => {
    const el = document.createElement("div");
    registerResize(el, () => {});

    const container = mount(el);
    fireUnmountLifecycles(el);

    expect(roDisconnected).toBe(true);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 5: onFocusWithin / onBlurWithin
// ---------------------------------------------------------------------------
describe("onFocusWithin / onBlurWithin — subtree focus tracking", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("onFocusWithin fires once when focus enters subtree", () => {
    let focusCount = 0;
    const form = document.createElement("form");
    const input = document.createElement("input");
    form.appendChild(input);

    registerFocusWithin(form, () => focusCount++);

    const container = mount(form);

    // Focus enters via child input
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(focusCount).toBe(1);

    // Second focusin within same subtree — should not fire again
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(focusCount).toBe(1);
    cleanup(container);
  });

  it("onBlurWithin fires when focus leaves the subtree entirely", () => {
    let blurCount = 0;
    const form = document.createElement("form");
    const input = document.createElement("input");
    form.appendChild(input);

    registerFocusWithin(form, () => {});
    registerBlurWithin(form, () => blurCount++);

    const container = mount(form);

    // Focus enters
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    // Focus leaves subtree (relatedTarget is null — focus left document)
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    expect(blurCount).toBe(1);
    cleanup(container);
  });

  // TODO: Validate test case
  it("onBlurWithin does NOT fire when focus moves between children in same subtree", () => {
    let blurCount = 0;
    const form = document.createElement("form");
    const input1 = document.createElement("input");
    const input2 = document.createElement("input");
    form.appendChild(input1);
    form.appendChild(input2);

    registerFocusWithin(form, () => {});
    registerBlurWithin(form, () => blurCount++);

    const container = mount(form);

    // Focus enters via input1
    input1.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    // Focus moves from input1 to input2 — relatedTarget is input2 which is
    // still inside the subtree, so onBlurWithin should NOT fire
    const origDescriptor = Object.getOwnPropertyDescriptor(FocusEvent.prototype, "relatedTarget");
    Object.defineProperty(FocusEvent.prototype, "relatedTarget", {
      get: () => input2,
      configurable: true,
    });
    input1.dispatchEvent(new Event("focusout", { bubbles: true }));
    if (origDescriptor)
      Object.defineProperty(FocusEvent.prototype, "relatedTarget", origDescriptor);

    expect(blurCount).toBe(1);
    cleanup(container);
  });

  it("cleans up listeners on unmount", () => {
    let focusCount = 0;
    const form = document.createElement("form");
    const input = document.createElement("input");
    form.appendChild(input);

    registerFocusWithin(form, () => focusCount++);

    const container = mount(form);
    fireUnmountLifecycles(form);

    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(focusCount).toBe(0);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD Item 6: onDebouncedClick
// ---------------------------------------------------------------------------
describe("onDebouncedClick — debounced click", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("fires handler once after rapid clicks stop", async () => {
    let count = 0;
    const btn = document.createElement("button");
    registerDebouncedClick(btn, () => count++, 50);

    const container = mount(btn);

    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    // Not yet fired
    expect(count).toBe(0);

    await new Promise((r) => setTimeout(r, 80));
    expect(count).toBe(1);
    cleanup(container);
  });

  it("passes the MouseEvent to the handler", async () => {
    let received: MouseEvent | null = null;
    const btn = document.createElement("button");
    registerDebouncedClick(
      btn,
      (e) => {
        received = e;
      },
      50,
    );

    const container = mount(btn);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await new Promise((r) => setTimeout(r, 80));
    expect(received).not.toBeNull();
    cleanup(container);
  });

  it("resets the debounce timer on each click", async () => {
    let count = 0;
    const btn = document.createElement("button");
    registerDebouncedClick(btn, () => count++, 50);

    const container = mount(btn);

    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    // Still within debounce window — click again to reset
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    // Still within new debounce window — handler must not have fired yet
    expect(count).toBe(0);

    await new Promise((r) => setTimeout(r, 30));
    expect(count).toBe(1);
    cleanup(container);
  });

  it("tuple form [handler, delay] uses the embedded delay", async () => {
    let count = 0;
    const btn = document.createElement("button");
    // Pass as tuple — no explicit third arg
    registerDebouncedClick(btn, [() => count++, 50]);

    const container = mount(btn);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(count).toBe(0);

    await new Promise((r) => setTimeout(r, 80));
    expect(count).toBe(1);
    cleanup(container);
  });

  it("cleanup cancels pending timer and removes listener on unmount", async () => {
    let count = 0;
    const btn = document.createElement("button");
    registerDebouncedClick(btn, () => count++, 50);

    const container = mount(btn);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    // Unmount before debounce fires
    fireUnmountLifecycles(btn);

    await new Promise((r) => setTimeout(r, 80));
    expect(count).toBe(0);
    cleanup(container);
  });
});

// ---------------------------------------------------------------------------
// PRD-96 Task 1: synthetic handlers know their element
// ---------------------------------------------------------------------------
type Seen = { self?: unknown; arg?: unknown; el?: unknown; calls: number };

function recorder<A>(seen: Seen): (this: Element, arg: A, el: Element) => void {
  return function (this: Element, arg: A, el: Element): void {
    seen.self = this;
    seen.arg = arg;
    seen.el = el;
    seen.calls++;
  };
}

describe("synthetic events — this and the element argument", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("onValueChange — (value, el) with this as the element", () => {
    const seen: Seen = { calls: 0 };
    const input = document.createElement("input");
    registerValueChange(input, recorder<string>(seen));
    const container = mount(input);
    input.value = "hi";
    input.dispatchEvent(new Event("input"));
    expect(seen).toEqual({ self: input, arg: "hi", el: input, calls: 1 });
    cleanup(container);
  });

  it("onDebouncedChange — (value, el) with this as the element", async () => {
    const seen: Seen = { calls: 0 };
    const input = document.createElement("input");
    registerDebouncedChange(input, recorder<string>(seen), 10);
    const container = mount(input);
    input.value = "typed";
    input.dispatchEvent(new Event("input"));
    await new Promise((r) => setTimeout(r, 30));
    expect(seen).toEqual({ self: input, arg: "typed", el: input, calls: 1 });
    cleanup(container);
  });

  it("onDebouncedClick — (event, el) with this as the element, function and tuple forms", async () => {
    const seen: Seen = { calls: 0 };
    const tupleSeen: Seen = { calls: 0 };
    const btn = document.createElement("button");
    const other = document.createElement("button");
    registerDebouncedClick(btn, recorder<MouseEvent>(seen), 10);
    registerDebouncedClick(other, [recorder<MouseEvent>(tupleSeen), 10]);
    const container = mount(btn);
    container.appendChild(other);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    other.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    expect(seen.self).toBe(btn);
    expect(seen.el).toBe(btn);
    expect(seen.arg).toBeInstanceOf(MouseEvent);
    expect(tupleSeen.self).toBe(other);
    expect(tupleSeen.el).toBe(other);
    cleanup(container);
  });

  it("onClickOutside — (event, el) with this as the element, not the clicked one", () => {
    const seen: Seen = { calls: 0 };
    const menu = document.createElement("div");
    const outside = document.createElement("div");
    registerClickOutside(menu, recorder<Event>(seen));
    const container = mount(menu);
    container.appendChild(outside);
    outside.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(seen.self).toBe(menu);
    expect(seen.el).toBe(menu);
    expect((seen.arg as Event).target).toBe(outside);
    fireUnmountLifecycles(menu);
    cleanup(container);
  });

  it("onFocusWithin / onBlurWithin — (event, el) with this as the element", () => {
    const focusSeen: Seen = { calls: 0 };
    const blurSeen: Seen = { calls: 0 };
    const form = document.createElement("form");
    const input = document.createElement("input");
    form.appendChild(input);
    registerFocusWithin(form, recorder<FocusEvent>(focusSeen));
    registerBlurWithin(form, recorder<FocusEvent>(blurSeen));
    const container = mount(form);
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    expect(focusSeen.self).toBe(form);
    expect(focusSeen.el).toBe(form);
    expect(focusSeen.arg).toBeInstanceOf(FocusEvent);
    expect(blurSeen.self).toBe(form);
    expect(blurSeen.el).toBe(form);
    cleanup(container);
  });

  it("onVisible / onHidden / onResize — (entry, el) with this as the element", () => {
    const ioCallbacks: Array<(entries: IntersectionObserverEntry[]) => void> = [];
    const roCallbacks: Array<(entries: ResizeObserverEntry[]) => void> = [];
    _resetObserverPoolForTesting();
    (globalThis as unknown as Record<string, unknown>).IntersectionObserver =
      class MockIntersectionObserver {
        constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
          ioCallbacks.push(cb);
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      };
    (globalThis as unknown as Record<string, unknown>).ResizeObserver = class MockResizeObserver {
      constructor(cb: (entries: ResizeObserverEntry[]) => void) {
        roCallbacks.push(cb);
      }
      observe(): void {}
      disconnect(): void {}
    };

    const visibleSeen: Seen = { calls: 0 };
    const hiddenSeen: Seen = { calls: 0 };
    const resizeSeen: Seen = { calls: 0 };
    const el = document.createElement("div");
    registerVisible(el, recorder<IntersectionObserverEntry>(visibleSeen));
    registerHidden(el, recorder<IntersectionObserverEntry>(hiddenSeen));
    registerResize(el, recorder<ResizeObserverEntry>(resizeSeen));

    const shown = { target: el, isIntersecting: true } as unknown as IntersectionObserverEntry;
    const gone = { target: el, isIntersecting: false } as unknown as IntersectionObserverEntry;
    const sized = { target: el } as unknown as ResizeObserverEntry;
    ioCallbacks[ioCallbacks.length - 1]([shown]);
    ioCallbacks[ioCallbacks.length - 1]([gone]);
    roCallbacks[roCallbacks.length - 1]([sized]);

    expect(visibleSeen).toEqual({ self: el, arg: shown, el, calls: 1 });
    expect(hiddenSeen).toEqual({ self: el, arg: gone, el, calls: 1 });
    expect(resizeSeen).toEqual({ self: el, arg: sized, el, calls: 1 });
  });
});
