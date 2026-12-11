import { Database } from "bun:sqlite";

import type { ColumnDef } from "@fast/core/server";
import type { BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";

import type { AuthDatabase } from "./types";

// ---------------------------------------------------------------------------
// Auth schema migration, delegated to Better Auth's own migrator.
//
// Better Auth owns the table definitions (user, session, account,
// verification, plus custom user fields), so Fast keeps no copy of them.
// getMigrations() compares that schema with the database and creates or
// extends only what is missing, which makes every run idempotent.
// ---------------------------------------------------------------------------

type AdditionalFields = Record<
  string,
  {
    type: "string" | "number";
    required: boolean;
    input?: false;
    defaultValue?: string | number;
    unique?: boolean;
  }
>;

/** Accepts a bun:sqlite Database or the handle `createDb` returns. */
export function resolveAuthDatabase(db: AuthDatabase): Database {
  if (db instanceof Database) return db;
  if (db && typeof db === "object" && "_db" in db && db._db instanceof Database) return db._db;
  throw new Error(
    "@fast/auth: db must be a bun:sqlite Database or the handle from createDb (@fast/core/server).",
  );
}

/** Maps custom user-field defs to Better Auth's additionalFields config. */
export function buildAdditionalFields(
  defs: Record<string, ColumnDef> | undefined,
  clientWritable: readonly string[] = [],
): AdditionalFields | undefined {
  if (!defs || Object.keys(defs).length === 0) return undefined;
  const fields: AdditionalFields = {};
  for (const [name, def] of Object.entries(defs)) {
    const type = def.type === "integer" || def.type === "real" ? "number" : "string";
    const serverOwned = !clientWritable.includes(name);
    const defaultValue = def.default;
    const literalDefault = typeof defaultValue === "string" || typeof defaultValue === "number";
    fields[name] = {
      type,
      required: Boolean(def.notNull),
      // Guards trust these columns (role, plan), so a client body must not set them
      // unless the app names the field in user.clientWritableFields.
      ...(serverOwned ? { input: false as const } : {}),
      ...(serverOwned && def.notNull && literalDefault ? { defaultValue } : {}),
      ...(def.unique ? { unique: true } : {}),
    };
  }
  return fields;
}

// The last migration started on each database. Two runs that overlap on one
// database both see a table as missing and the second CREATE fails, so each
// run waits for the one before it.
const lastMigration = new WeakMap<object, Promise<void>>();

/** Creates or extends the tables the given Better Auth options need. */
export function runAuthMigrations(options: BetterAuthOptions): Promise<void> {
  const key = options.database ?? options;
  const previous = lastMigration.get(key) ?? Promise.resolve();
  const run = previous
    .catch(() => {})
    .then(async () => {
      const { runMigrations } = await getMigrations(options);
      await runMigrations();
    });
  lastMigration.set(key, run);
  return run;
}

/**
 * Creates the auth tables if they do not already exist, and adds columns for
 * custom user fields (PRD-23) that a previous run did not know about.
 *
 * A field added to a table that already has rows must be nullable: SQLite
 * cannot add a NOT NULL column without a database default.
 *
 * Only the base tables and custom fields are known here, not the Better Auth
 * plugins behind Fast's providers. Those add no tables today; a mounted
 * `createAuth()` plugin migrates with its full options either way.
 *
 * Idempotent: safe to call on every app start.
 */
export async function migrateAuth(
  db: AuthDatabase,
  customFields?: Record<string, ColumnDef>,
): Promise<void> {
  const database = resolveAuthDatabase(db);
  const additionalFields = buildAdditionalFields(customFields);
  await runAuthMigrations({
    database,
    ...(additionalFields ? { user: { additionalFields } } : {}),
  });
}
