import {
  _setSSR,
  conditional,
  ErrorBoundary,
  For,
  h,
  Match,
  Show,
  Switch,
  state,
} from "@fast/core";

function mount(node: Node): HTMLDivElement {
  const container = document.createElement("div");
  container.appendChild(node);
  return container;
}

export function runControlFlowDemo(): void {
  _setSSR(false);

  // ---------------------------------------------------------------------------
  // Show — conditional mounting
  // ---------------------------------------------------------------------------

  const visible = state(false);
  const child = h("span", null, "Hello from Show");
  const fallback = h("em", null, "Loading…");
  const showContainer = mount(Show({ when: visible, fallback, children: child }));

  console.assert(
    showContainer.querySelector("em") !== null,
    "[control-flow:Show] fallback should render when when=false",
  );
  console.assert(
    showContainer.querySelector("span") === null,
    "[control-flow:Show] children should be hidden when when=false",
  );

  visible.value = true;
  console.assert(
    showContainer.querySelector("span") !== null,
    "[control-flow:Show] children should render after when becomes true",
  );
  console.assert(
    showContainer.querySelector("em") === null,
    "[control-flow:Show] fallback should be hidden after when becomes true",
  );
  console.log("[control-flow] Show OK — swaps children/fallback reactively");

  // onMount / onUnmount lifecycle
  let mounted = false;
  let unmounted = false;
  const lifecycleChild = h("div", {
    onMount: () => {
      mounted = true;
    },
    onUnmount: () => {
      unmounted = true;
    },
  });
  const lcVisible = state(false);
  mount(Show({ when: lcVisible, children: lifecycleChild }));

  lcVisible.value = true;
  console.assert(mounted, "[control-flow:Show] onMount should fire on insertion");
  lcVisible.value = false;
  console.assert(unmounted, "[control-flow:Show] onUnmount should fire on removal");
  console.log("[control-flow] Show lifecycle OK — onMount / onUnmount fire correctly");

  // ---------------------------------------------------------------------------
  // For — keyed list reconciliation
  // ---------------------------------------------------------------------------

  type Item = { id: string; label: string };
  const items = state<Item[]>([
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
  ]);

  const forContainer = mount(
    For({
      each: items,
      children: (item: Item) => h("li", { key: item.id }, item.label),
    }),
  );

  console.assert(
    forContainer.querySelectorAll("li").length === 2,
    "[control-flow:For] should render 2 items initially",
  );

  // Capture node identity before update.
  const [nodeA] = Array.from(forContainer.querySelectorAll("li"));

  // Add a new item — existing nodes must keep their identity.
  items.value = [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
    { id: "c", label: "Gamma" },
  ];
  console.assert(
    forContainer.querySelectorAll("li").length === 3,
    "[control-flow:For] should render 3 items after addition",
  );
  const [newNodeA] = Array.from(forContainer.querySelectorAll("li"));
  console.assert(newNodeA === nodeA, "[control-flow:For] unchanged node must keep identity");

  // Reorder — no re-creation.
  const [, , nodeC] = Array.from(forContainer.querySelectorAll("li"));
  items.value = [
    { id: "c", label: "Gamma" },
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
  ];
  const [firstAfterReorder] = Array.from(forContainer.querySelectorAll("li"));
  console.assert(
    firstAfterReorder === nodeC,
    "[control-flow:For] reorder must move nodes, not re-create",
  );
  console.log("[control-flow] For OK — keyed reconciliation preserves node identity");

  // ---------------------------------------------------------------------------
  // Switch / Match — first truthy case
  // ---------------------------------------------------------------------------

  const tab = state<"home" | "about" | "contact">("home");
  const isHome = state(true);
  const isAbout = state(false);
  const isContact = state(false);
  tab.subscribe((v) => {
    isHome.value = v === "home";
    isAbout.value = v === "about";
    isContact.value = v === "contact";
  });

  const switchContainer = mount(
    Switch({
      children: [
        Match({ when: isHome, children: h("section", null, "Home Page") }),
        Match({ when: isAbout, children: h("section", null, "About Page") }),
        Match({ when: isContact, children: h("section", null, "Contact Page") }),
      ],
    }),
  );

  console.assert(
    switchContainer.textContent === "Home Page",
    "[control-flow:Switch] should show Home initially",
  );
  console.assert(
    switchContainer.querySelectorAll("section").length === 1,
    "[control-flow:Switch] only one section should be in the DOM",
  );

  tab.value = "about";
  console.assert(
    switchContainer.textContent === "About Page",
    "[control-flow:Switch] should switch to About",
  );
  console.assert(
    switchContainer.querySelectorAll("section").length === 1,
    "[control-flow:Switch] still only one section after switch",
  );

  tab.value = "contact";
  console.assert(
    switchContainer.textContent === "Contact Page",
    "[control-flow:Switch] should switch to Contact",
  );
  console.log("[control-flow] Switch/Match OK — renders first truthy case, no stale nodes");

  // ---------------------------------------------------------------------------
  // ErrorBoundary — synchronous render error
  // ---------------------------------------------------------------------------

  const safeContainer = mount(
    ErrorBoundary({
      fallback: (err) => h("p", null, `Error: ${err.message}`),
      children: () => h("div", null, "safe content"),
    }),
  );
  console.assert(
    safeContainer.textContent === "safe content",
    "[control-flow:ErrorBoundary] renders children when no error",
  );

  const errorContainer = mount(
    ErrorBoundary({
      fallback: (err) => h("p", null, `Caught: ${err.message}`),
      children: () => {
        throw new Error("boom");
        // biome-ignore lint/correctness/noUnreachable: demo throw
        return h("div", null);
      },
    }),
  );
  console.assert(
    errorContainer.querySelector("p") !== null,
    "[control-flow:ErrorBoundary] fallback should render on error",
  );
  console.assert(
    errorContainer.textContent === "Caught: boom",
    "[control-flow:ErrorBoundary] fallback receives error message",
  );
  console.log("[control-flow] ErrorBoundary OK — catches render errors and shows fallback");

  // ---------------------------------------------------------------------------
  // conditional() — compiler anchor pattern
  // ---------------------------------------------------------------------------

  const flag = state(true);
  const condContainer = mount(conditional(flag, () => h("span", null, "visible")));

  console.assert(
    condContainer.querySelector("span") !== null,
    "[control-flow:conditional] node inserted when condition is true",
  );

  flag.value = false;
  console.assert(
    condContainer.querySelector("span") === null,
    "[control-flow:conditional] node removed when condition becomes false",
  );

  flag.value = true;
  console.assert(
    condContainer.querySelector("span") !== null,
    "[control-flow:conditional] node re-inserted when condition becomes true again",
  );

  // Ternary variant.
  const ternaryFlag = state(true);
  const ternaryContainer = mount(
    conditional(
      ternaryFlag,
      () => h("b", null, "then"),
      () => h("i", null, "else"),
    ),
  );
  console.assert(
    ternaryContainer.textContent === "then",
    "[control-flow:conditional] ternary then-branch",
  );
  ternaryFlag.value = false;
  console.assert(
    ternaryContainer.textContent === "else",
    "[control-flow:conditional] ternary else-branch",
  );
  console.log("[control-flow] conditional() OK — anchor pattern, && and ternary both work");
}
