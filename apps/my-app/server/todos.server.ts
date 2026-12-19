// Server functions. The `.server` suffix keeps this file, and the SQLite driver
// behind it, out of the browser bundle; rpc() is what makes an export callable
// from a component. An unwrapped export stays unreachable.
//
// A function that takes arguments declares them as a schema: the server checks every
// call against it, and a bad one is refused before the function runs. The schema
// also tidies the input (trim) so the function gets clean values.
//
// This lives outside routes/ because a `.server.ts` file under routes/ is refused.
import { rpc } from "@fast/core/server";
import { z } from "zod";

import db from "../db";

export interface Todo {
  id: number;
  title: string;
  done: boolean;
}

export const listTodos = rpc(async (): Promise<Todo[]> => {
  const rows = db._db.query("SELECT id, title, done FROM todos ORDER BY id").all() as {
    id: number;
    title: string;
    done: number | null;
  }[];
  return rows.map((row) => ({ id: row.id, title: row.title, done: row.done === 1 }));
});

// The todos form's action: called over RPC with JavaScript, and by the server when the
// form is posted without it. It takes the form's values.
export const addTodo = rpc(
  z.tuple([z.object({ title: z.string().trim().min(1, "A todo needs a title.").max(200) })]),
  async ({ title }): Promise<void> => {
    db._db.run("INSERT INTO todos (title, done) VALUES (?, 0)", [title]);
  },
);

export const toggleTodo = rpc(z.tuple([z.number().int()]), async (id): Promise<void> => {
  db._db.run("UPDATE todos SET done = 1 - COALESCE(done, 0) WHERE id = ?", [id]);
});
