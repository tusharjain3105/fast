import { compute, For, Form, form, query, Show } from "@fast/core";

import { addTodo, listTodos, type Todo, toggleTodo } from "../../server/todos.server";

// Reads and writes the database through rpc(). On the server the calls run
// directly; in the browser each one is a POST to /__fast/rpc. The `key` hands
// the server's result to the browser so the page does not fetch it twice.
export const title = "Todos";

// At module level so the server awaits it: the list is in the page even with JavaScript off.
export const todos = query(() => listTodos(), { key: "todos" });

// <Form of={draft}> posts this page without JavaScript; with it, submit() calls addTodo
// over RPC. Either way the same validator runs first, and the schema checks again.
const draft = form({
  fields: {
    title: { value: "", validate: (v: string) => (v.trim() ? null : "A todo needs a title.") },
  },
  action: addTodo,
  onSuccess: () => {
    todos.refetch();
  },
});

export default function TodosPage() {
  async function toggle(todo: Todo): Promise<void> {
    await toggleTodo(todo.id);
    todos.refetch();
  }

  return (
    <main style={{ maxWidth: "32rem", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <h1 style={{ color: "#38bdf8" }}>Todos</h1>

      <Form of={draft} style={{ display: "flex", gap: "0.5rem" }}>
        <input
          bind:value={draft.title}
          placeholder="What needs doing?"
          style={{
            flex: 1,
            padding: "0.5rem 0.75rem",
            borderRadius: "0.5rem",
            border: "1px solid #334155",
            background: "#1e293b",
            color: "white",
          }}
        />
        <button type="submit" style={{ padding: "0.5rem 1rem", borderRadius: "0.5rem" }}>
          Add
        </button>
      </Form>
      <p style={{ color: "#f87171" }}>
        {draft.title.error ?? (draft.submitError instanceof Error ? draft.submitError.message : "")}
      </p>

      <Show when={todos.loading}>
        <p style={{ color: "#94a3b8" }}>Loading…</p>
      </Show>
      <ul style={{ listStyle: "none", padding: 0 }}>
        <For each={compute(() => todos.data.value ?? [])}>
          {(todo: Todo) => (
            <li key={todo.id} style={{ padding: "0.25rem 0" }}>
              <label>
                <input type="checkbox" checked={todo.done} onChange={() => toggle(todo)} />{" "}
                {todo.title}
              </label>
            </li>
          )}
        </For>
      </ul>
    </main>
  );
}
