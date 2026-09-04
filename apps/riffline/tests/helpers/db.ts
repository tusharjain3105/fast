import type { Database } from "bun:sqlite";

import { openDatabase } from "../../db/migrate";

/** A fresh in-memory database with the full schema, isolated per test. */
export function openTestDb(): Database {
  return openDatabase(":memory:");
}

let handleCounter = 0;

export function seedUser(
  database: Database,
  over: Partial<{ handle: string; email: string; role: string; bannedAt: string | null }> = {},
): number {
  const handle = over.handle ?? `user${++handleCounter}`;
  const row = database
    .query(
      `INSERT INTO users (handle, email, display_name, bio, password_hash, role, banned_at, created_at)
       VALUES (?, ?, ?, '', 'x', ?, ?, ?) RETURNING id`,
    )
    .get(
      handle,
      over.email ?? `${handle}@example.test`,
      handle,
      over.role ?? "member",
      over.bannedAt ?? null,
      new Date().toISOString(),
    ) as { id: number };
  return row.id;
}
