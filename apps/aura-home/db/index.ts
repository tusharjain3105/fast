// ---------------------------------------------------------------------------
// Database instance — creates the SQLite-backed Drizzle db for Aura Home.
// ---------------------------------------------------------------------------

import { createDb } from "@fast/db";
import * as schema from "./schema";

// createDb() returns a union type of possible adapters. We use `as any`
// to avoid union-type narrowing issues in downstream db.select().from()
// calls. TypeScript can't narrow the union based on the 'sqlite' literal
// at this call site. The runtime type is correct: BunSQLiteDatabase.
// biome-ignore lint/suspicious/noExplicitAny: union type narrowing workaround
export const db = createDb({
  adapter: "sqlite",
  schema,
  url: "./aura-home.db",
}) as any;
