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
  { type: "string" | "number"; required: boolean; unique?: boolean }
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
): AdditionalFields | undefined {
  if (!defs || Object.keys(defs).length === 0) return undefined;
  const fields: AdditionalFields = {};
  for (const [name, def] of Object.entries(defs)) {
    const type = def.type === "integer" || def.type === "real" ? "number" : "string";
    fields[name] = {
      type,
      required: Boolean(def.notNull),
      ...(def.unique ? { unique: true } : {}),
    };
  }
  return fields;
}

/** Creates or extends the tables the given Better Auth options need. */
export async function runAuthMigrations(options: BetterAuthOptions): Promise<void> {
  const { runMigrations } = await getMigrations(options);
  await runMigrations();
}

/**
 * Creates the auth tables if they do not already exist, and adds columns for
 * custom user fields (PRD-23) that a previous run did not know about.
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
