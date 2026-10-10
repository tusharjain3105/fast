// PRD-63/64 — server functions for Studio's specs: one that touches the database,
// so its trace has an rpc span with a sql span inside; one that writes, for dry
// runs; and one with typed parameters, for the Playground's form.

import { rpc } from "@fast/core/server";

import db from "../db/index";

// Its own table, so dry-run writes never meet the Database view's fixture schema.
db._db.run("CREATE TABLE IF NOT EXISTS studio_visits (id INTEGER PRIMARY KEY, label TEXT NOT NULL)");

export const tracedLookup = rpc(async (email: string) => {
  return db._db.query("SELECT ? AS email").get(email);
});

export const addVisit = rpc(async (label: string): Promise<number> => {
  db._db.run("INSERT INTO studio_visits (label) VALUES (?)", [label]);
  return (db._db.query("SELECT count(*) AS n FROM studio_visits").get() as { n: number }).n;
});

export const countVisits = rpc(async (): Promise<number> => {
  return (db._db.query("SELECT count(*) AS n FROM studio_visits").get() as { n: number }).n;
});

export const typedEcho = rpc(
  async (title: string, done?: boolean, priority = 1, tags?: string[]) => ({
    title,
    done: done ?? null,
    priority,
    tags: tags ?? [],
  }),
);
