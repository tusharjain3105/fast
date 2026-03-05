// Public API

export type { CreateDbConfig } from "./create-db";
export { createDb } from "./create-db";
export { ConfigError } from "./errors";

// ---------------------------------------------------------------------------
// Drizzle schema helpers — re-exported from a single import path (fast/db)
// ---------------------------------------------------------------------------

// Relations
// Query operators
export {
  and,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  or,
  relations,
  sql,
} from "drizzle-orm";
// Column types — Postgres (aliased to avoid name collisions with sqlite exports)
export {
  boolean,
  integer as pgInteger,
  json,
  jsonb,
  pgTable,
  serial,
  text as pgText,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
// Table constructors
// Column types — SQLite
// Constraints and keys
export {
  blob,
  foreignKey,
  index,
  integer,
  numeric,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
