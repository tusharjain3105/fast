// Fixture for createRpcTester (PRD-64): server functions that read the session a
// middleware sets, carry codec types, throw, and write to the database.
import { Fast, rpc } from "@fast/core/server";

import db from "../db/index";

export const whoami = rpc(
  async () => (Fast.server?.session as { user?: string } | null)?.user ?? null,
);

export const stamp = rpc(async (at: Date) => ({ at, year: at.getUTCFullYear() }));

export const fail = rpc(async () => {
  throw new Error("the notes table is on fire");
});

export const addNote = rpc(async (text: string) => {
  db._db.run("INSERT INTO notes (text) VALUES (?)", [text]);
  return (db._db.query("SELECT count(*) AS n FROM notes").get() as { n: number }).n;
});
