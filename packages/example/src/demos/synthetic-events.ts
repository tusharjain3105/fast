import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import {
  _setSSR,
  fireUnmountLifecycles,
  registerBlurWithin,
  registerClickOutside,
  registerDebouncedChange,
  registerFocusWithin,
  registerResize,
  registerValueChange,
  registerVisible,
} from "@fast/core";

export async function runSyntheticEventsDemo(): Promise<void> {
  _setSSR(false);

  // -----------------------------------------------------------------------
  // 1. onValueChange — fires only when value actually changes
  // -----------------------------------------------------------------------
  const vcValues: string[] = [];
  const vcInput = document.createElement("input");
  vcInput.value = "";
  registerValueChange(vcInput, (v) => vcValues.push(v));
  document.body.appendChild(vcInput);

  vcInput.value = "hello";
  vcInput.dispatchEvent(new Event("input"));
  vcInput.dispatchEvent(new Event("input")); // same value — should not fire again

  console.assert(
    vcValues.length === 1 && vcValues[0] === "hello",
    "[synthetic] onValueChange — fired once for new value",
  );
  console.assert(vcValues.length === 1, "[synthetic] onValueChange — skipped duplicate value");
  console.log(
    `[synthetic] onValueChange OK — fired ${vcValues.length} time(s), value: "${vcValues[0]}"`,
  );
  vcInput.remove();

  // -----------------------------------------------------------------------
  // 2. onDebouncedChange — fires once after rapid typing stops
  // -----------------------------------------------------------------------
  const dcValues: string[] = [];
  const dcInput = document.createElement("input");
  registerDebouncedChange(dcInput, (v) => dcValues.push(v), 50);
  document.body.appendChild(dcInput);

  dcInput.value = "a";
  dcInput.dispatchEvent(new Event("input"));
  dcInput.value = "ab";
  dcInput.dispatchEvent(new Event("input"));
  dcInput.value = "abc";
  dcInput.dispatchEvent(new Event("input"));

  console.assert(
    dcValues.length === 0,
    "[synthetic] onDebouncedChange — not fired yet during typing",
  );
  await new Promise((r) => setTimeout(r, 80));
  console.assert(
    dcValues.length === 1 && dcValues[0] === "abc",
    "[synthetic] onDebouncedChange — fired once after delay",
  );
  console.log(`[synthetic] onDebouncedChange OK — fired once with final value: "${dcValues[0]}"`);

  // Cleanup cancels pending timer
  const dcInput2 = document.createElement("input");
  const dcEarlyValues: string[] = [];
  registerDebouncedChange(dcInput2, (v) => dcEarlyValues.push(v), 50);
  document.body.appendChild(dcInput2);
  dcInput2.value = "cancelled";
  dcInput2.dispatchEvent(new Event("input"));
  fireUnmountLifecycles(dcInput2);
  await new Promise((r) => setTimeout(r, 80));
  console.assert(
    dcEarlyValues.length === 0,
    "[synthetic] onDebouncedChange — cleanup cancels pending timer",
  );
  console.log("[synthetic] onDebouncedChange cleanup OK — unmount cancelled pending fire");
  dcInput.remove();
  dcInput2.remove();

  // -----------------------------------------------------------------------
  // 3. onClickOutside — fires on click outside element's subtree
  // -----------------------------------------------------------------------
  let outsideCount = 0;
  const coTarget = document.createElement("div");
  const coChild = document.createElement("span");
  const coSibling = document.createElement("div");
  coTarget.appendChild(coChild);
  document.body.appendChild(coTarget);
  document.body.appendChild(coSibling);

  registerClickOutside(coTarget, () => outsideCount++);

  coChild.dispatchEvent(new Event("click", { bubbles: true })); // inside — no fire
  coTarget.dispatchEvent(new Event("click", { bubbles: true })); // self — no fire
  coSibling.dispatchEvent(new Event("click", { bubbles: true })); // outside — fires

  console.assert(outsideCount === 1, "[synthetic] onClickOutside — fired once for outside click");
  console.log(
    `[synthetic] onClickOutside OK — fired ${outsideCount} time(s) (inside clicks ignored)`,
  );

  // Cleanup
  const coCount2Before = outsideCount;
  fireUnmountLifecycles(coTarget);
  coSibling.dispatchEvent(new Event("click", { bubbles: true }));
  console.assert(
    outsideCount === coCount2Before,
    "[synthetic] onClickOutside cleanup — no fire after unmount",
  );
  console.log("[synthetic] onClickOutside cleanup OK — document listener removed on unmount");
  coTarget.remove();
  coSibling.remove();

  // -----------------------------------------------------------------------
  // 4. onVisible / onHidden — IntersectionObserver-backed (mocked)
  //
  // Install mock before first registerVisible call so the pool creates its
  // observer using our mock constructor. Use a unique threshold (0.42) to
  // guarantee a fresh pool entry regardless of prior demo state.
  // -----------------------------------------------------------------------
  let ioCallback: ((entries: any[]) => void) | null = null;
  (globalThis as any).IntersectionObserver = class MockIO {
    constructor(cb: (entries: any[]) => void) {
      ioCallback = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  let visibleCount = 0;
  let hiddenCount = 0;
  const ioEl = document.createElement("img");
  const ioEl2 = document.createElement("img");

  // Use distinct thresholds so each gets its own pool entry and callback
  registerVisible(ioEl, () => visibleCount++, 0.42);

  // Helper breaks TypeScript's control-flow narrowing: a function parameter
  // is not narrowed the same way a captured `let` variable is.
  function fireObserver(fn: ((entries: unknown[]) => void) | null, entries: unknown[]): void {
    if (fn) fn(entries);
  }

  fireObserver(ioCallback, [{ target: ioEl, isIntersecting: true }]);
  console.assert(visibleCount === 1, "[synthetic] onVisible — fired when isIntersecting=true");

  fireObserver(ioCallback, [{ target: ioEl, isIntersecting: false }]);
  console.assert(visibleCount === 1, "[synthetic] onVisible — not fired when isIntersecting=false");

  const { registerHidden } = await import("@fast/core");

  // Fresh mock callback for the hidden observer (threshold 0.43)
  let ioCallback2: ((entries: any[]) => void) | null = null;
  (globalThis as any).IntersectionObserver = class MockIO2 {
    constructor(cb: (entries: any[]) => void) {
      ioCallback2 = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  registerHidden(ioEl2, () => hiddenCount++, 0.43);
  fireObserver(ioCallback2, [{ target: ioEl2, isIntersecting: false }]);
  console.assert(hiddenCount === 1, "[synthetic] onHidden — fired when isIntersecting=false");

  console.log(
    `[synthetic] onVisible/onHidden OK — visible fired ${visibleCount}×, hidden fired ${hiddenCount}×`,
  );

  // -----------------------------------------------------------------------
  // 5. onResize — ResizeObserver-backed (mocked)
  // -----------------------------------------------------------------------
  let roCallback: ((entries: any[]) => void) | null = null;
  let roDisconnected = false;
  (globalThis as any).ResizeObserver = class MockRO {
    constructor(cb: (entries: any[]) => void) {
      roCallback = cb;
    }
    observe() {}
    disconnect() {
      roDisconnected = true;
    }
  };

  let resizeEntry: any = null;
  const roEl = document.createElement("div");
  registerResize(roEl, (e) => {
    resizeEntry = e;
  });
  document.body.appendChild(roEl);

  const mockEntry = { target: roEl, contentRect: { width: 300, height: 200 } };
  fireObserver(roCallback, [mockEntry]);
  console.assert(
    resizeEntry === mockEntry,
    "[synthetic] onResize — handler called with ResizeObserverEntry",
  );
  console.log(`[synthetic] onResize OK — entry width: ${resizeEntry?.contentRect?.width}`);

  fireUnmountLifecycles(roEl);
  console.assert(
    roDisconnected,
    "[synthetic] onResize cleanup — ResizeObserver disconnected on unmount",
  );
  console.log("[synthetic] onResize cleanup OK — observer disconnected on unmount");
  roEl.remove();

  // -----------------------------------------------------------------------
  // 6. onFocusWithin / onBlurWithin — subtree focus tracking
  // -----------------------------------------------------------------------
  let focusCount = 0;
  let blurCount = 0;
  const form = document.createElement("form");
  const fInput1 = document.createElement("input");
  form.appendChild(fInput1);
  document.body.appendChild(form);

  registerFocusWithin(form, () => focusCount++);
  registerBlurWithin(form, () => blurCount++);

  // Focus enters subtree — fires once
  fInput1.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  fInput1.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); // second — no re-fire
  console.assert(focusCount === 1, "[synthetic] onFocusWithin — fires once on entry");

  // Focus leaves subtree (relatedTarget null = left document)
  fInput1.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
  console.assert(blurCount === 1, "[synthetic] onBlurWithin — fires when focus leaves subtree");

  console.log(
    `[synthetic] onFocusWithin/onBlurWithin OK — focus fired ${focusCount}×, blur fired ${blurCount}×`,
  );

  // Cleanup removes listeners
  fireUnmountLifecycles(form);
  fInput1.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  console.assert(focusCount === 1, "[synthetic] onFocusWithin cleanup — no fire after unmount");
  console.log("[synthetic] focus cleanup OK — listeners removed on unmount");
  form.remove();

  console.log("[synthetic] all synthetic-events demos passed ✓");
}
