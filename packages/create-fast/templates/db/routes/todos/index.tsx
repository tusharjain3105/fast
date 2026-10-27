import { compute, For, isValidationError, query, Show, state } from "@fast/core";

import { addTodo, listTodos, type Todo, toggleTodo } from "../../server/todos.server";

// Reads and writes the database through rpc(). On the server the calls run
// directly; in the browser each one is a POST to /__fast/rpc. The `key` hands
// the server's result to the browser so the page does not fetch it twice.
export const title = "Todos";

export default function TodosPage() {
  const todos = query(() => listTodos(), { key: "todos" });
  const draft = state("");
  const error = state("");

  async function add(event: Event): Promise<void> {
    event.preventDefault();
    // The server checks too; this just saves a round trip for the obvious case.
    if (draft.value.trim() === "") {
      error.value = "A todo needs a title.";
      return;
    }
    try {
      await addTodo(draft.value);
      draft.value = "";
      error.value = "";
      todos.refetch();
    } catch (cause) {
      // A refused argument carries one message per issue, from the schema.
      if (isValidationError(cause)) error.value = cause.issues.map((i) => i.message).join(" ");
      else error.value = cause instanceof Error ? cause.message : "Could not add that.";
    }
  }

  async function toggle(todo: Todo): Promise<void> {
    await toggleTodo(todo.id);
    todos.refetch();
  }

  return (
    <main style={{ maxWidth: "32rem", margin: "0 auto", padding: "2.5rem 1.5rem" }}>
      <h1 style={{ color: "#38bdf8" }}>Todos</h1>

      <form onSubmit={add} style={{ display: "flex", gap: "0.5rem" }}>
        <input
          bind:value={draft}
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
      </form>
      <p style={{ color: "#f87171" }}>{error}</p>

      <Show when={todos.loading}>
        <p style={{ color: "#94a3b8" }}>Loading…</p>
      </Show>
      <ul style={{ listStyle: "none", padding: 0 }}>
        <For each={compute(() => todos.data.value ?? [])}>
          {(todo: Todo) => (
            <li style={{ padding: "0.25rem 0" }}>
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
