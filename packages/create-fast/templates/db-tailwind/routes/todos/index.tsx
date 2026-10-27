import { compute, For, isValidationError, query, Show, state } from "@fast/core";

import { addTodo, listTodos, type Todo, toggleTodo } from "../../server/todos.server";
import { Button } from "../_ui/button";
import { Card, CardBody, CardTitle } from "../_ui/card";
import { inputClass } from "../_ui/input";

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
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Todos</h1>

      <Card>
        <CardTitle>Stored in SQLite</CardTitle>
        <CardBody>
          <form onSubmit={add} className="flex gap-2">
            <input bind:value={draft} placeholder="What needs doing?" className={inputClass} />
            <Button type="submit">Add</Button>
          </form>
          <p className="mt-2 text-sm text-red-500">{error}</p>

          <Show when={todos.loading}>
            <p className="text-sm text-muted-foreground">Loading…</p>
          </Show>
          <ul className="mt-4 space-y-2">
            <For each={compute(() => todos.data.value ?? [])}>
              {(todo: Todo) => (
                <li>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={todo.done} onChange={() => toggle(todo)} />
                    {todo.title}
                  </label>
                </li>
              )}
            </For>
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
