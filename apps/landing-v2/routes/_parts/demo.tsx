import { type State, state } from "@fast/core";

import { NAME } from "../../data/brand";

// The signature element. The left pane is real Fast: each Row reads its own score signal, and a
// MutationObserver on the board flashes whatever the DOM actually wrote, so the flash is
// measured, not scripted. The right pane is a labelled model of a re-render framework: the same
// change marks the board and every row, as React DevTools' "highlight updates" would.

const PLAYERS = ["Ada", "Grace", "Linus", "Margaret", "Ken", "Barbara"];
const SEED = [12, 9, 7, 7, 4, 2];

// Counts every time a demo component function runs. A click that re-ran one would move it.
let componentRuns = 0;

interface Counters {
  writes: State<number>;
  reruns: State<number>;
  modelRuns: State<number>;
}

interface Session {
  observer: MutationObserver;
  runsAtStart: number;
}

let session: Session | null = null;

function restartFlash(elements: Iterable<Element>): void {
  for (const element of elements) {
    element.classList.remove("flash");
    // Reading layout restarts the CSS animation when the same element flashes twice in a row.
    void (element as HTMLElement).offsetWidth;
    element.classList.add("flash");
  }
}

// Set up on the first click rather than on mount: handlers are what hydration guarantees, and
// nothing needs observing before the first change.
function observe(target: EventTarget | null, counters: Counters): void {
  if (session) return;
  const pane = (target as Element | null)?.closest('[data-testid="demo-fast"]');
  const board = pane?.querySelector("[data-board]");
  if (!pane || !board) return;
  const observer = new MutationObserver((records) => {
    // A node is written when its text is edited in place or it is inserted. Removals are the
    // other half of a replacement, not a second write.
    const nodes = new Set<Node>();
    for (const record of records) {
      if (record.type === "characterData") nodes.add(record.target);
      for (const node of record.addedNodes) nodes.add(node);
    }
    const written = new Set<Element>();
    for (const node of nodes) {
      const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
      if (element) written.add(element);
    }
    for (const old of pane.querySelectorAll(".flash")) old.classList.remove("flash");
    restartFlash(written);
    counters.writes.value = nodes.size;
    counters.reruns.value = componentRuns - (session?.runsAtStart ?? componentRuns);
  });
  // Text and child changes only: the flash itself is a class change, which must not count.
  observer.observe(board, { characterData: true, childList: true, subtree: true });
  session = { observer, runsAtStart: componentRuns };
}

function flashModel(target: EventTarget | null, counters: Counters): void {
  const root = (target as Element | null)
    ?.closest("[data-demo]")
    ?.querySelector('[data-testid="demo-model"]');
  if (!root) return;
  const marks = root.querySelectorAll("[data-model-board], [data-model-row]");
  for (const old of root.querySelectorAll(".flash")) old.classList.remove("flash");
  restartFlash(marks);
  counters.modelRuns.value += marks.length;
}

function Row(props: { index: number; name: string; score: State<number>; counters: Counters }) {
  componentRuns++;
  return (
    <li class="board-row" data-testid={`demo-row-${props.index}`}>
      <span class="board-name">{props.name}</span>
      <span class="board-score" data-testid="score">
        {props.score}
      </span>
      <button
        type="button"
        class="board-add"
        aria-label={`Add a point for ${props.name}`}
        onClick={(event: MouseEvent) => {
          observe(event.currentTarget, props.counters);
          props.score.value++;
          flashModel(event.currentTarget, props.counters);
        }}
      >
        +1
      </button>
    </li>
  );
}

function Board(props: { scores: State<number>[]; counters: Counters }) {
  componentRuns++;
  return (
    <ol class="board" data-board>
      {PLAYERS.map((name, index) => (
        <Row index={index} name={name} score={props.scores[index]} counters={props.counters} />
      ))}
    </ol>
  );
}

export function Demo() {
  const scores = SEED.map((seed) => state(seed));
  const counters: Counters = { writes: state(0), reruns: state(0), modelRuns: state(0) };

  return (
    <div class="demo" data-demo>
      <section class="pane pane-fast" data-testid="demo-fast" aria-labelledby="pane-fast-title">
        <header class="pane-head">
          <h2 id="pane-fast-title" class="pane-title">
            {NAME}, live
          </h2>
          <p class="pane-sub">Press +1. Green marks what the DOM really wrote.</p>
        </header>
        <Board scores={scores} counters={counters} />
        <dl class="pane-stats">
          <div>
            <dt>DOM nodes written, last click</dt>
            <dd data-testid="writes">{counters.writes}</dd>
          </div>
          <div>
            <dt>Components re-run</dt>
            <dd data-testid="reruns">{counters.reruns}</dd>
          </div>
        </dl>
      </section>

      <section class="pane pane-model" data-testid="demo-model" aria-labelledby="pane-model-title">
        <header class="pane-head">
          <h2 id="pane-model-title" class="pane-title">
            Re-render the tree <span class="tag">model</span>
          </h2>
          <p class="pane-sub">The same change, where the component that owns it runs again.</p>
        </header>
        <div class="model-board" data-model-board>
          <span class="model-label">{"<Board>"}</span>
          <ol class="board">
            {PLAYERS.map((name, index) => (
              <li class="board-row" data-model-row>
                <span class="model-label">{"<Row>"}</span>
                <span class="board-name">{name}</span>
                <span class="board-score">{scores[index]}</span>
              </li>
            ))}
          </ol>
        </div>
        <dl class="pane-stats">
          <div>
            <dt>Component functions run, total</dt>
            <dd data-testid="model-runs">{counters.modelRuns}</dd>
          </div>
        </dl>
        <p class="pane-note">
          Not a measurement of any one framework. It models the scores lifted into Board, as when a
          parent owns the list: setting that state runs Board and, by default, every Row under it,
          then diffs the result. State kept in each Row would re-render only that row. Memoization,
          or the React Compiler, can skip unchanged rows; that is work you or a compiler add. React
          DevTools' "highlight updates" shows the same picture.
        </p>
      </section>
    </div>
  );
}
