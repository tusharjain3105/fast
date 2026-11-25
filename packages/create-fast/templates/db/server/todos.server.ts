// Server functions. The `.server` suffix keeps this file, and the SQLite driver
// behind it, out of the browser bundle; rpc() is what makes an export callable
// from a component. An unwrapped export stays unreachable.
//
// A function that takes arguments declares them as a schema: the server checks every
// call against it, and a bad one is refused before the function runs. The schema
// also tidies the input (trim) so the function gets clean values.
//
// This lives outside routes/ because a `.server.ts` file under routes/ is refused.
import { type RowOf, rpc } from "@fast/core/server";
import { z } from "zod";

import db from "../db";

// The row type comes from the schema in db/index.ts: done is a boolean, id a uuid string.
export type Todo = RowOf<typeof db.todos>;

export const listTodos = rpc(async (): Promise<Todo[]> =>
  db.todos.find({}, { orderBy: { createdAt: "asc" } }),
);

// The todos form's action: called over RPC with JavaScript, and by the server when the
// form is posted without it. It takes the form's values.
export const addTodo = rpc(
  z.tuple([z.object({ title: z.string().trim().min(1, "A todo needs a title.").max(200) })]),
  async ({ title }): Promise<void> => {
    db.todos.insert({ title });
  },
);

export const toggleTodo = rpc(z.tuple([z.string().uuid()]), async (id): Promise<void> => {
  const todo = db.todos.findOne({ id });
  if (todo === null) return;
  db.todos.update({ id }, { done: !todo.done });
});
