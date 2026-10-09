// PRD-63 — a server function that touches the database, so a trace of it has
// an rpc span with a sql span inside.

import { rpc } from "@fast/core/server";

import db from "../db/index";

export const tracedLookup = rpc(async (email: string) => {
  return db._db.query("SELECT ? AS email").get(email);
});
