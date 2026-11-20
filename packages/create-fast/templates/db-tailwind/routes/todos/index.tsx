import { compute, For, Form, form, query, Show } from "@fast/core";

import { addTodo, listTodos, type Todo, toggleTodo } from "../../server/todos.server";
import { Button } from "../_ui/button";
import { Card, CardBody, CardTitle } from "../_ui/card";
import { inputClass } from "../_ui/input";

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
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Todos</h1>

      <Card>
        <CardTitle>Stored in SQLite</CardTitle>
        <CardBody>
          <Form of={draft} className="flex gap-2">
            <input
              bind:value={draft.title}
              placeholder="What needs doing?"
              className={inputClass}
            />
            <Button type="submit">Add</Button>
          </Form>
          <p className="mt-2 text-sm text-red-500">
            {draft.title.error ??
              (draft.submitError instanceof Error ? draft.submitError.message : "")}
          </p>

          <Show when={todos.loading}>
            <p className="text-sm text-muted-foreground">Loading…</p>
          </Show>
          <ul className="mt-4 space-y-2">
            <For each={compute(() => todos.data.value ?? [])}>
              {(todo: Todo) => (
                <li key={todo.id}>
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
