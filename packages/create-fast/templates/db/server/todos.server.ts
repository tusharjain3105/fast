// Server functions. The `.server` suffix keeps this file, and the SQLite driver
// behind it, out of the browser bundle; rpc() is what makes an export callable
// from a component. An unwrapped export stays unreachable.
//
// This lives outside routes/ because a `.server.ts` file under routes/ is refused.
import { rpc } from "@fast/core/server";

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

export const addTodo = rpc(async (title: string): Promise<void> => {
  const trimmed = title.trim();
  if (trimmed === "") throw new Error("A todo needs a title.");
  db._db.run("INSERT INTO todos (title, done) VALUES (?, 0)", [trimmed]);
});

export const toggleTodo = rpc(async (id: number): Promise<void> => {
  db._db.run("UPDATE todos SET done = 1 - COALESCE(done, 0) WHERE id = ?", [id]);
});
