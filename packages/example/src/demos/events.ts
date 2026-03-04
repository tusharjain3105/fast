import {
  _setSSR,
  compute,
  fireMountLifecycles,
  fireUnmountLifecycles,
  h,
  LIFECYCLE_EVENTS,
  makeGuardedUpdate,
  NON_BUBBLING_EVENTS,
  normalizeEventName,
  registerEvent,
  registerLifecycle,
  state,
  unregisterEvent,
} from "@fast/core";

export function runEventsDemo(): void {
  _setSSR(false);

  // -----------------------------------------------------------------------
  // 1. Event delegation — single document listener dispatches to elements
  // -----------------------------------------------------------------------
  const logA: string[] = [];
  const logB: string[] = [];
  const btnA = document.createElement("button");
  const btnB = document.createElement("button");

  registerEvent(btnA, "click", () => logA.push("A"));
  registerEvent(btnB, "click", () => logB.push("B"));

  document.body.appendChild(btnA);
  document.body.appendChild(btnB);

  btnA.dispatchEvent(new Event("click", { bubbles: true }));
  btnB.dispatchEvent(new Event("click", { bubbles: true }));

  console.assert(logA.length === 1 && logA[0] === "A", "[events] delegation — btnA handler fired");
  console.assert(logB.length === 1 && logB[0] === "B", "[events] delegation — btnB handler fired");
  console.log("[events] delegation OK — separate handlers dispatched via single document listener");

  btnA.remove();
  btnB.remove();

  // -----------------------------------------------------------------------
  // 2. unregisterEvent — handler is removed
  // -----------------------------------------------------------------------
  let count = 0;
  const btn = document.createElement("button");
  registerEvent(btn, "click", () => count++);
  document.body.appendChild(btn);

  btn.dispatchEvent(new Event("click", { bubbles: true }));
  console.assert(count === 1, "[events] unregister — click fires before unregister");

  unregisterEvent(btn, "click");
  btn.dispatchEvent(new Event("click", { bubbles: true }));
  console.assert(count === 1, "[events] unregister — click no longer fires after unregister");
  console.log("[events] unregisterEvent OK — handler removed");

  btn.remove();

  // -----------------------------------------------------------------------
  // 3. Event name normalisation
  // -----------------------------------------------------------------------
  console.assert(normalizeEventName("onClick") === "click", "[events] normalise onClick → click");
  console.assert(
    normalizeEventName("onMouseEnter") === "mouseenter",
    "[events] normalise onMouseEnter → mouseenter",
  );
  console.assert(normalizeEventName("onclick") === "click", "[events] normalise onclick → click");
  console.log("[events] normalizeEventName OK");

  // -----------------------------------------------------------------------
  // 4. Non-bubbling events attach directly
  // -----------------------------------------------------------------------
  let focusFired = false;
  const input = document.createElement("input");
  registerEvent(input, "focus", () => {
    focusFired = true;
  });
  document.body.appendChild(input);

  input.dispatchEvent(new FocusEvent("focus"));
  console.assert(focusFired, "[events] non-bubbling focus attached directly");
  console.assert(NON_BUBBLING_EVENTS.has("focus"), "[events] focus is in NON_BUBBLING_EVENTS");
  console.assert(!NON_BUBBLING_EVENTS.has("click"), "[events] click is NOT in NON_BUBBLING_EVENTS");
  console.log("[events] non-bubbling direct attach OK");

  input.remove();

  // -----------------------------------------------------------------------
  // 5. Lifecycle events — onMount fires after DOM insertion
  // -----------------------------------------------------------------------
  let mountSaw = false;
  const mountEl = h("div", {
    id: "demo-mount",
    onMount: () => {
      mountSaw = document.querySelector("#demo-mount") !== null;
    },
  }) as HTMLElement;

  document.body.appendChild(mountEl);
  fireMountLifecycles(mountEl);
  console.assert(mountSaw, "[events] onMount — element was queryable during handler");
  console.log("[events] onMount OK — fires after DOM insertion");

  mountEl.remove();

  // -----------------------------------------------------------------------
  // 6. Lifecycle events — onUnmount fires before removal
  // -----------------------------------------------------------------------
  let unmountConnected = false;
  const unmountEl = h("div", {
    onUnmount: () => {
      unmountConnected = unmountEl.isConnected;
    },
  }) as HTMLElement;

  document.body.appendChild(unmountEl);
  fireUnmountLifecycles(unmountEl);
  console.assert(
    unmountConnected,
    "[events] onUnmount — element.isConnected was true during handler",
  );
  console.log("[events] onUnmount OK — fires before detach");

  unmountEl.remove();

  // -----------------------------------------------------------------------
  // 7. Bottom-up fire order (children before parents)
  // -----------------------------------------------------------------------
  const order: string[] = [];
  const child = h("span", { onMount: () => order.push("child") }) as HTMLElement;
  const parent = h("div", { onMount: () => order.push("parent") }, child) as HTMLElement;
  document.body.appendChild(parent);
  fireMountLifecycles(parent);

  console.assert(
    order[0] === "child" && order[1] === "parent",
    "[events] mount order — child before parent",
  );
  console.log(`[events] bottom-up mount order OK — ${order.join(" → ")}`);

  parent.remove();

  // -----------------------------------------------------------------------
  // 8. onBeforeRender returning false cancels DOM update
  // -----------------------------------------------------------------------
  const guardedEl = document.createElement("div");
  guardedEl.textContent = "original";
  registerLifecycle(guardedEl, "beforerender", () => false);

  const guardedUpdate = makeGuardedUpdate(guardedEl, () => {
    guardedEl.textContent = "blocked";
  });
  guardedUpdate();
  console.assert(
    guardedEl.textContent === "original",
    "[events] onBeforeRender — update was cancelled",
  );
  console.log(`[events] onBeforeRender cancel OK — text stayed: ${guardedEl.textContent}`);

  // -----------------------------------------------------------------------
  // 9. onRender fires after DOM patch with updated state
  // -----------------------------------------------------------------------
  const renderEl = document.createElement("div");
  renderEl.textContent = "before";
  let captured = "";
  registerLifecycle(renderEl, "render", () => {
    captured = renderEl.textContent ?? "";
  });

  const renderUpdate = makeGuardedUpdate(renderEl, () => {
    renderEl.textContent = "after";
  });
  renderUpdate();
  console.assert(captured === "after", "[events] onRender — saw updated content");
  console.log(`[events] onRender OK — captured: ${captured}`);

  // -----------------------------------------------------------------------
  // 10. Reactive compute child guarded by onBeforeRender
  // -----------------------------------------------------------------------
  const sig = state("hello");
  const reactiveEl = h(
    "div",
    {
      onBeforeRender: () => false,
    },
    compute(() => sig.value),
  ) as HTMLElement;

  console.assert(reactiveEl.textContent === "hello", "[events] reactive guard — initial value");
  sig.value = "world";
  console.assert(
    reactiveEl.textContent === "hello",
    "[events] reactive guard — update blocked by onBeforeRender",
  );
  console.log(
    `[events] reactive onBeforeRender guard OK — blocked update to: ${reactiveEl.textContent}`,
  );

  // -----------------------------------------------------------------------
  // 11. LIFECYCLE_EVENTS set
  // -----------------------------------------------------------------------
  console.assert(LIFECYCLE_EVENTS.has("mount"), "[events] LIFECYCLE_EVENTS has mount");
  console.assert(LIFECYCLE_EVENTS.has("unmount"), "[events] LIFECYCLE_EVENTS has unmount");
  console.assert(LIFECYCLE_EVENTS.has("render"), "[events] LIFECYCLE_EVENTS has render");
  console.assert(
    LIFECYCLE_EVENTS.has("beforerender"),
    "[events] LIFECYCLE_EVENTS has beforerender",
  );
  console.assert(!LIFECYCLE_EVENTS.has("click"), "[events] click is NOT a lifecycle event");
  console.log("[events] LIFECYCLE_EVENTS constant OK");

  console.log("[events] all demos passed ✓");
}
