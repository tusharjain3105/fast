// biome-ignore lint/suspicious/noExplicitAny: drizzle db instances vary by adapter
type AnyDb = any;

// ---------------------------------------------------------------------------
// Auth schema migration — idempotent CREATE TABLE IF NOT EXISTS statements.
//
// Called on plugin mount so the four auth tables (user, session, account,
// verification) exist before any request is handled. Using raw SQL avoids a
// dependency on drizzle-kit or external migration files.
// ---------------------------------------------------------------------------

const CREATE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS "user" (
    "id"             TEXT PRIMARY KEY NOT NULL,
    "name"           TEXT NOT NULL,
    "email"          TEXT NOT NULL UNIQUE,
    "email_verified" INTEGER NOT NULL DEFAULT 0,
    "image"          TEXT,
    "created_at"     INTEGER NOT NULL,
    "updated_at"     INTEGER NOT NULL
  )`,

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
 */
export function migrateAuth(db: AnyDb): void {
  // Access the underlying bun:sqlite Database via drizzle's internal session.
  const client: { exec: (sql: string) => void } = db.session?.client ?? db.$client ?? db._client;

  if (!client || typeof client.exec !== "function") {
    throw new Error(
      "migrateAuth: could not access the underlying SQLite client from the drizzle db instance.",
    );
  }

  for (const sql of CREATE_STATEMENTS) {
    client.exec(sql);
  }
}
