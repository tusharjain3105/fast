import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register();

import { _setSSR, compute, Fragment, h, state } from "@fast/core";

export function runDomDemo(): void {
  _setSSR(false);

  // --- static element creation ---
  const div = h("div", { className: "container", id: "root" }, "Hello, Fast!") as HTMLElement;
  console.assert(div.tagName.toLowerCase() === "div", "[dom] tag should be div");
  console.assert(div.className === "container", "[dom] className should be set");
  console.assert(div.getAttribute("id") === "root", "[dom] id attribute should be set");
  console.assert(div.textContent === "Hello, Fast!", "[dom] text content should match");
  console.log("[dom] static element creation OK");

  // --- event listener ---
  let clicks = 0;
  const btn = h(
    "button",
    {
      onClick: () => {
        clicks++;
      },
    },
    "Click me",
  ) as HTMLElement;
  btn.click();
  btn.click();
  console.assert(clicks === 2, "[dom] onClick should fire on each click");
  console.log(`[dom] event listener OK — clicks: ${clicks}`);

  // --- nested elements ---
  const list = h(
    "ul",
    null,
    h("li", null, "item 1"),
    h("li", null, "item 2"),
    h("li", null, "item 3"),
  ) as HTMLElement;
  console.assert(list.children.length === 3, "[dom] ul should have 3 li children");
  console.assert(list.children[0].textContent === "item 1", "[dom] first li content");
  console.log("[dom] nested elements OK");

  // --- Fragment ---
  const frag = Fragment({
    children: [h("span", null, "A") as HTMLElement, h("span", null, "B") as HTMLElement],
  }) as DocumentFragment;
  console.assert(frag.childNodes.length === 2, "[dom] Fragment should have 2 children");
  console.log("[dom] Fragment OK");

  // --- compute() child: initial render ---
  const greeting = state("Hello");
  const el = h(
    "p",
    null,
    compute(() => `${greeting.value}, world!`),
  ) as HTMLElement;
  console.assert(el.textContent === "Hello, world!", "[dom] reactive child initial render");
  console.log(`[dom] reactive child initial render OK — ${el.textContent}`);

  // --- compute() child: live DOM update ---
  greeting.value = "Goodbye";
  console.assert(
    el.textContent === "Goodbye, world!",
    "[dom] reactive child should update in place",
  );
  console.log(`[dom] reactive child update OK — ${el.textContent}`);

  // --- multiple independent reactive children ---
  const first = state("John");
  const last = state("Doe");
  const nameEl = h(
    "span",
    null,
    compute(() => first.value),
    " ",
    compute(() => last.value),
  ) as HTMLElement;

  console.assert(nameEl.textContent === "John Doe", "[dom] two reactive children initial");
  first.value = "Jane";
  console.assert(nameEl.textContent === "Jane Doe", "[dom] only first name node updated");
  last.value = "Smith";
  console.assert(nameEl.textContent === "Jane Smith", "[dom] only last name node updated");
  console.log(`[dom] independent reactive children OK — ${nameEl.textContent}`);

  // --- component function runs exactly once ---
  let renderCount = 0;
  const score = state(0);

  function ScoreBoard({ label, children }: { label: string; children?: unknown }) {
    renderCount++;
    return h(
      "div",
      null,
      `${label}: `,
      compute(() => String(score.value)),
    );
  }

  const board = h(ScoreBoard, { label: "Score" }) as HTMLElement;
  console.assert(renderCount === 1, "[dom] component should render once");
  console.assert(board.textContent === "Score: 0", "[dom] initial score");

  score.value = 42;
  console.assert(renderCount === 1, "[dom] component must NOT re-render after state change");
  console.assert(board.textContent === "Score: 42", "[dom] DOM updates surgically via compute()");
  console.log(
    "[dom] component one-time execution OK — renders: " +
      renderCount +
      ", score: " +
      board.textContent,
  );
}
