import { bind, compute, For, form, query, state, store } from "@fast/core";

// PRD-59 fixture: every row of the bind:value / bind:checked control matrix, a
// store member and a <For> item, plain value= staying one way, and the reactive
// reads the compiler used to miss ({f.name.error}, {q.loading}).
export default function BindingPage() {
  const text = state("hello");
  const oneWay = state("fixed");
  const plain = state("plain");
  const draft = store({ handle: "ada", done: false });
  const todos = store({
    items: [
      { id: "a", done: false },
      { id: "b", done: true },
    ],
  });
  const agreed = state(false);
  const age = state<number | null>(30);
  const colours = state<string[]>(["green"]);
  const size = state("m");
  const orphan = state("xl");

  const viaValue = form({
    validateOn: "blur",
    fields: { name: { value: "", validate: (v: string) => (v.length < 3 ? "too short" : null) } },
  });
  const viaBind = form({
    validateOn: "blur",
    fields: { name: { value: "", validate: (v: string) => (v.length < 3 ? "too short" : null) } },
  });

  const slow = query(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return "loaded";
  });

  return (
    <section data-testid="binding-page" style={{ padding: "1rem" }}>
      <input data-testid="text" bind:value={text} />
      <span data-testid="text-out">{text}</span>

      <input data-testid="one-way" value={oneWay.value} />
      <span data-testid="one-way-out">{oneWay}</span>

      <input data-testid="plain" value={plain} />
      <span data-testid="plain-out">{plain}</span>

      <input data-testid="store-handle" bind:value={draft.handle} />
      <span data-testid="store-handle-out">{draft.handle}</span>
      <input data-testid="store-done" type="checkbox" bind:checked={draft.done} />
      <span data-testid="store-done-out">{String(draft.done)}</span>

      <For each={todos.items}>
        {(todo) => <input data-testid={`todo-${todo.id}`} type="checkbox" bind:checked={todo.done} />}
      </For>
      <span data-testid="todos-done">
        {compute(() =>
          todos.items
            .filter((t) => t.done)
            .map((t) => t.id)
            .join(","),
        )}
      </span>

      <input data-testid="agreed" type="checkbox" bind:checked={agreed} />
      <span data-testid="agreed-out">{String(agreed.value)}</span>

      <input data-testid="age" type="number" bind:value={age} />
      <span data-testid="age-out">{JSON.stringify(age.value)}</span>

      <select data-testid="colours" multiple bind:value={colours}>
        <option value="red">Red</option>
        <option value="green">Green</option>
        <option value="blue">Blue</option>
      </select>
      <span data-testid="colours-out">{colours.value.join(",")}</span>

      <fieldset>
        <input data-testid="size-s" type="radio" name="size" value="s" bind:checked={size} />
        <input data-testid="size-m" type="radio" name="size" value="m" bind:checked={size} />
        <input data-testid="size-l" type="radio" name="size" value="l" bind:checked={size} />
      </fieldset>
      <span data-testid="size-out">{size}</span>

      <fieldset>
        <input data-testid="orphan-a" type="radio" name="orphan" value="a" bind:checked={orphan} />
        <input data-testid="orphan-b" type="radio" name="orphan" value="b" bind:checked={orphan} />
      </fieldset>

      <input data-testid="via-value" bind:value={viaValue.name} />
      <span data-testid="via-value-error">{viaValue.name.error}</span>
      <span data-testid="via-value-touched">{String(viaValue.name.touched)}</span>

      <input data-testid="via-bind" {...bind(viaBind.name)} />
      <span data-testid="via-bind-error">{viaBind.name.error}</span>
      <span data-testid="via-bind-touched">{String(viaBind.name.touched)}</span>

      <button type="button" data-testid="refetch" onClick={() => slow.refetch()}>
        refetch
      </button>
      <span data-testid="loading">{slow.loading}</span>
      <span data-testid="status">{slow.status}</span>
      <span data-testid="blur-sink" tabIndex={0}>
        sink
      </span>
    </section>
  );
}
