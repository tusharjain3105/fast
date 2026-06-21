import { For, Match, Show, state, Switch } from "@fast/core";

// Control-flow page — exercises <Show>, <Switch>/<Match>, and <For> so the E2E
// specs can verify these components ADOPT their server-rendered DOM during
// hydration and react to changes afterwards (PRD-32.5).
export default function ControlFlowPage() {
  const open = state(true);
  const tab = state("a");
  const items = state([
    { id: 1, name: "Alice" },
    { id: 2, name: "Bob" },
  ]);
  let nextId = 3;

  return (
    <section data-testid="cf-page" style={{ padding: "1rem" }}>
      {/* <Show> — toggle between children and fallback */}
      <button type="button" data-testid="toggle-show" onClick={() => (open.value = !open.value)}>
        toggle
      </button>
      <Show when={open} fallback={<p data-testid="cf-closed">Closed</p>}>
        <section data-testid="cf-shown">Shown</section>
      </Show>

      {/* <Switch>/<Match> — swap active case */}
      <button type="button" data-testid="to-b" onClick={() => (tab.value = "b")}>
        to b
      </button>
      <Switch>
        <Match when={tab.value === "a"}>
          <span data-testid="cf-a">A</span>
        </Match>
        <Match when={tab.value === "b"}>
          <span data-testid="cf-b">B</span>
        </Match>
      </Switch>

      {/* <For> — surgical list mutation */}
      <button
        type="button"
        data-testid="add-item"
        onClick={() => (items.value = [...items.value, { id: nextId, name: `New${nextId++}` }])}
      >
        add
      </button>
      <ul data-testid="cf-list">
        <For each={items}>
          {(item) => (
            <li key={item.id} data-testid={`li-${item.id}`}>
              {item.name}
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}
