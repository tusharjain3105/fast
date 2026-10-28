// PRD-46 criteria 4 and 5 — replacing a mounted component, and refusing to.
//
// The swap is the easy half. The half that matters is the refusal: signals are
// matched by creation order, so if an edit added, removed or reordered one, the
// nth old value would land in a signal that means something else. The page would
// render, look right, and hold the wrong data. Every one of those cases has to
// end in a reload instead.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _resetHmrRegistry, _setHmrEnabled, getInstances } from "../../src/hmr/registry";
import { swapComponent } from "../../src/hmr/swap";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

beforeEach(() => {
  _setSSR(false);
  _setHmrEnabled(true);
  _resetHmrRegistry();
});

afterEach(() => {
  _setHmrEnabled(false);
  _resetHmrRegistry();
  _setSSR(true);
});

type Comp = ((props: Record<string, unknown>) => Node) & {
  __fastId?: string;
  __fastSig?: string | null;
};

function tag(fn: (props: Record<string, unknown>) => Node, id: string, sig: string | null): Comp {
  const c = fn as Comp;
  c.__fastId = id;
  c.__fastSig = sig;
  return c;
}

describe("swapping a mounted component", () => {
  it("replaces the rendered output and keeps the signal's value", () => {
    const Before = tag(
      () => {
        const n = state(0);
        return h(
          "button",
          null,
          compute(() => `before ${n.value}`),
        );
      },
      "m#C",
      "state:n",
    );

    const host = document.createElement("div");
    host.appendChild(h(Before, null));
    // Simulate the user interacting: the value is no longer its initial one.
    getInstances("m#C")[0]!.signals[0]!.value = 3;
    expect(host.textContent).toBe("before 3");

    const After = tag(
      () => {
        const n = state(0);
        return h(
          "button",
          null,
          compute(() => `after ${n.value}`),
        );
      },
      "m#C",
      "state:n",
    );

    const outcome = swapComponent("m#C", After, "state:n");
    expect(outcome.swapped).toBe(1);
    expect(outcome.reason).toBeUndefined();
    // New markup, old value.
    expect(host.textContent).toBe("after 3");
  });

  it("keeps a handler bound after the swap", () => {
    let clicks = 0;
    const make = (label: string): Comp =>
      tag(
        () => {
          const n = state(0);
          return h(
            "button",
            {
              onClick: () => {
                clicks++;
                n.value++;
              },
            },
            label,
          );
        },
        "m#B",
        "state:n",
      );

    const host = document.createElement("div");
    document.body.appendChild(host);
    host.appendChild(h(make("one"), null));
    swapComponent("m#B", make("two"), "state:n");

    (host.querySelector("button") as HTMLElement).click();
    expect(clicks).toBe(1);
  });

  it("leaves a sibling component's nodes alone", () => {
    const A = tag(() => h("p", null, "a"), "m#A", "");
    const B = tag(() => h("p", null, "b"), "m#B", "");
    const host = document.createElement("div");
    host.appendChild(h(A, null));
    const bNode = h(B, null);
    host.appendChild(bNode);

    swapComponent(
      "m#A",
      tag(() => h("p", null, "a2"), "m#A", ""),
      "",
    );

    // Identity, not markup: a swap that rebuilt B would still look right.
    expect(host.lastChild).toBe(bNode as ChildNode);
    expect(host.textContent).toBe("a2b");
  });

  it("replaces a component that returned several sibling roots, as a unit", () => {
    const three = (prefix: string): Comp =>
      tag(
        () => {
          const frag = document.createDocumentFragment();
          for (const suffix of ["1", "2", "3"]) {
            frag.appendChild(h("span", null, prefix + suffix));
          }
          return frag;
        },
        "m#T",
        "",
      );

    const host = document.createElement("div");
    host.appendChild(document.createTextNode("["));
    host.appendChild(h(three("a"), null));
    host.appendChild(document.createTextNode("]"));

    swapComponent("m#T", three("b"), "");
    expect(host.textContent).toBe("[b1b2b3]");
  });

  it("swaps every mounted instance of the component", () => {
    const make = (label: string): Comp => tag(() => h("li", null, label), "m#L", "");
    const host = document.createElement("div");
    host.appendChild(h(make("x"), null));
    host.appendChild(h(make("x"), null));

    expect(swapComponent("m#L", make("y"), "").swapped).toBe(2);
    expect(host.textContent).toBe("yy");
  });

  it("registers the replacement, so it can be swapped again", () => {
    const make = (label: string): Comp =>
      tag(
        () => {
          const n = state(1);
          return h(
            "p",
            null,
            compute(() => `${label}${n.value}`),
          );
        },
        "m#R",
        "state:n",
      );

    const host = document.createElement("div");
    host.appendChild(h(make("a"), null));
    swapComponent("m#R", make("b"), "state:n");
    expect(swapComponent("m#R", make("c"), "state:n").swapped).toBe(1);
    expect(host.textContent).toBe("c1");
  });
});

describe("refusing to swap", () => {
  it("refuses when the signature changed", () => {
    const Before = tag(
      () => {
        const n = state(0);
        return h(
          "p",
          null,
          compute(() => String(n.value)),
        );
      },
      "m#S",
      "state:n",
    );

    const host = document.createElement("div");
    host.appendChild(h(Before, null));
    host.firstChild; // mounted

    const After = tag(
      () => {
        const n = state(0);
        const extra = state(9);
        return h(
          "p",
          null,
          compute(() => `${n.value}/${extra.value}`),
        );
      },
      "m#S",
      "state:n,state:extra",
    );

    const outcome = swapComponent("m#S", After, "state:n,state:extra");
    expect(outcome.swapped).toBe(0);
    expect(outcome.reason).toBe("signature-changed");
    // Untouched, so the caller can reload without a half-applied page.
    expect(host.textContent).toBe("0");
  });

  it("refuses when two signals were reordered", () => {
    const Before = tag(
      () => {
        const x = state("x");
        const y = state("y");
        return h(
          "p",
          null,
          compute(() => x.value + y.value),
        );
      },
      "m#O",
      "state:x,state:y",
    );
    const host = document.createElement("div");
    host.appendChild(h(Before, null));

    const After = tag(
      () => {
        const y = state("y");
        const x = state("x");
        return h(
          "p",
          null,
          compute(() => x.value + y.value),
        );
      },
      "m#O",
      "state:y,state:x",
    );

    expect(swapComponent("m#O", After, "state:y,state:x").reason).toBe("signature-changed");
  });

  it("refuses a component the compiler marked unswappable", () => {
    // A state() inside a branch: creation order is input-dependent, so position
    // carries no meaning and matching by it would pair the wrong values.
    const C = tag(() => h("p", null, "x"), "m#U", null);
    const host = document.createElement("div");
    host.appendChild(h(C, null));

    expect(swapComponent("m#U", C, null).reason).toBe("unswappable");
  });

  it("reports no instances rather than erroring", () => {
    const C = tag(() => h("p", null, "x"), "m#None", "");
    const outcome = swapComponent("m#None", C, "");
    expect(outcome.swapped).toBe(0);
    expect(outcome.reason).toBe("no-instances");
  });

  it("leaves the page intact when the replacement throws", () => {
    const Before = tag(() => h("p", null, "alive"), "m#E", "");
    const host = document.createElement("div");
    host.appendChild(h(Before, null));

    const Broken = tag(
      () => {
        throw new Error("boom");
      },
      "m#E",
      "",
    );

    const outcome = swapComponent("m#E", Broken, "");
    expect(outcome.swapped).toBe(0);
    expect(outcome.reason).toBe("threw");
    // The previous version is still mounted, not a blank page.
    expect(host.textContent).toBe("alive");
  });

  it("leaves every instance intact when a later one throws", () => {
    // With one instance a throw is trivially all-or-nothing. The bug only shows
    // with two: the first builds, the second throws, and an implementation that
    // swaps as it goes has already replaced half the page with no way back
    // except a reload. Found by deliberately reintroducing exactly that.
    let calls = 0;
    const Before = tag(() => h("p", null, "old"), "m#Half", "");
    const host = document.createElement("div");
    host.appendChild(h(Before, null));
    host.appendChild(h(Before, null));

    const SecondThrows = tag(
      () => {
        calls++;
        if (calls === 2) throw new Error("boom");
        return h("p", null, "new");
      },
      "m#Half",
      "",
    );

    const outcome = swapComponent("m#Half", SecondThrows, "");
    expect(outcome.swapped).toBe(0);
    expect(outcome.reason).toBe("threw");
    expect(host.textContent).toBe("oldold");
  });

  it("refuses every instance or none, never some", () => {
    // A partial swap leaves two versions of one component on screen, which is
    // worse than not swapping: the reload that follows is the only way back.
    const make = (label: string): Comp =>
      tag(
        () => {
          const n = state(0);
          return h(
            "p",
            null,
            compute(() => label + n.value),
          );
        },
        "m#P",
        "state:n",
      );

    const host = document.createElement("div");
    host.appendChild(h(make("a"), null));
    host.appendChild(h(make("a"), null));

    const outcome = swapComponent("m#P", make("b"), "state:n,state:added");
    expect(outcome.swapped).toBe(0);
    expect(host.textContent).toBe("a0a0");
  });
});

// --- Props ---
//
// A page component is called with its route params, and a component rendered
// as JSX is called with whatever the parent passed. Rebuilding it with empty
// props renders a different thing than the one on screen: a blog post loses its
// slug, a card loses its title.

describe("props", () => {
  it("rebuilds the replacement with the props the instance was built with", () => {
    const Greeting = tag(
      (props) => h("div", null, `hello ${String(props.name)}`),
      "routes/page.tsx#Greeting",
      "",
    );
    const host = document.createElement("main");
    document.body.appendChild(host);
    host.appendChild(h(Greeting, { name: "ada" }) as Node);
    expect(host.textContent).toBe("hello ada");

    const next = tag(
      (props) => h("div", null, `HI ${String(props.name)}`),
      "routes/page.tsx#Greeting",
      "",
    );
    expect(swapComponent("routes/page.tsx#Greeting", next, "").swapped).toBe(1);
    expect(host.textContent).toBe("HI ada");
  });
});
