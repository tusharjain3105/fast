import type { ColumnDef } from "@fast/core/server";

// oxlint-disable-next-line typescript/no-explicit-any -- drizzle db instances vary by adapter
type AnyDb = any;

// ---------------------------------------------------------------------------
// Auth schema migration — idempotent CREATE TABLE IF NOT EXISTS statements.
//
// Called on plugin mount so the four auth tables (user, session, account,
// verification) exist before any request is handled. Using raw SQL avoids a
// dependency on drizzle-kit or external migration files.
// ---------------------------------------------------------------------------

const SQL_TYPE: Record<ColumnDef["type"], string> = {
  integer: "INTEGER",
  text: "TEXT",
  real: "REAL",
  blob: "BLOB",
};

/** Renders a custom user column to its SQL fragment (column name = field key). */
function customColumnSQL(name: string, def: ColumnDef): string {
  let sql = `"${name}" ${SQL_TYPE[def.type]}`;
  if (def.notNull) sql += " NOT NULL";
  if (def.unique) sql += " UNIQUE";
  return sql;
}

/** Builds the user CREATE statement, appending any custom-field columns. */
function userCreateStatement(customFields?: Record<string, ColumnDef>): string {
  const columns = [
    `"id"             TEXT PRIMARY KEY NOT NULL`,
    `"name"           TEXT NOT NULL`,
    `"email"          TEXT NOT NULL UNIQUE`,
    `"email_verified" INTEGER NOT NULL DEFAULT 0`,
    `"image"          TEXT`,
    `"created_at"     INTEGER NOT NULL`,
    `"updated_at"     INTEGER NOT NULL`,
  ];
  if (customFields) {
    for (const [name, def] of Object.entries(customFields)) {
      columns.push(customColumnSQL(name, def));
    }
  }
  return `CREATE TABLE IF NOT EXISTS "user" (\n    ${columns.join(",\n    ")}\n  )`;
}

const OTHER_CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "session" (
    "id"          TEXT PRIMARY KEY NOT NULL,
    "expires_at"  INTEGER NOT NULL,
    "token"       TEXT NOT NULL UNIQUE,
    "created_at"  INTEGER NOT NULL,
    "updated_at"  INTEGER NOT NULL,
    "ip_address"  TEXT,
    "user_agent"  TEXT,
    "user_id"     TEXT NOT NULL REFERENCES "user"("id")
  )`,

  `CREATE TABLE IF NOT EXISTS "account" (
    "id"                        TEXT PRIMARY KEY NOT NULL,
    "account_id"                TEXT NOT NULL,
    "provider_id"               TEXT NOT NULL,
    "user_id"                   TEXT NOT NULL REFERENCES "user"("id"),
    "access_token"              TEXT,
    "refresh_token"             TEXT,
    "id_token"                  TEXT,
    "access_token_expires_at"   INTEGER,
    "refresh_token_expires_at"  INTEGER,
    "scope"                     TEXT,
    "password"                  TEXT,
    "created_at"                INTEGER NOT NULL,
    "updated_at"                INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS "verification" (
    "id"          TEXT PRIMARY KEY NOT NULL,
    "identifier"  TEXT NOT NULL,
    "value"       TEXT NOT NULL,
    "expires_at"  INTEGER NOT NULL,
    "created_at"  INTEGER,
    "updated_at"  INTEGER
  )`,
];

/**
 * Creates the four auth tables if they do not already exist.
 *
 * Idempotent — safe to call on every app start.
 * Supports SQLite drizzle instances (bun:sqlite) only for now.
 *
 * `customFields` (PRD-23) appends extra columns to the user table so the
 * schema, migration, and Better Auth additionalFields stay in sync.
 */
export function migrateAuth(db: AnyDb, customFields?: Record<string, ColumnDef>): void {
  // Access the underlying bun:sqlite Database via drizzle's internal session.
  const client: { exec: (sql: string) => void } = db.session?.client ?? db.$client ?? db._client;

  if (!client || typeof client.exec !== "function") {
    throw new Error(
      "migrateAuth: could not access the underlying SQLite client from the drizzle db instance.",
    );
  }

  client.exec(userCreateStatement(customFields));
  for (const sql of OTHER_CREATE_STATEMENTS) {
    client.exec(sql);
  }
}
