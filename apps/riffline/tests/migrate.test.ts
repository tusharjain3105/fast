import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { applyMigrations, openDatabase } from "../db/migrate";

describe("applyMigrations", () => {
  it("creates every table the app needs", () => {
    const database = openDatabase(":memory:");
    const tables = new Set(
      (
        database.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
          name: string;
        }[]
      ).map((r) => r.name),
    );
    for (const name of [
      "users",
      "riffs",
      "hashtags",
      "riff_hashtags",
      "reaction_kinds",
      "reactions",
      "follows",
      "hashtag_follows",
    ]) {
      expect(tables.has(name)).toBe(true);
    }
    database.close();
  });

  it("is idempotent - a second run applies nothing", () => {
    const database = new Database(":memory:");
    expect(applyMigrations(database).length).toBeGreaterThan(0);
    expect(applyMigrations(database)).toEqual([]);
    database.close();
  });

  it("seeds the three shipped reaction kinds", () => {
    const database = openDatabase(":memory:");
    const kinds = (
      database.query("SELECT kind FROM reaction_kinds ORDER BY sort_order").all() as {
        kind: string;
      }[]
    ).map((r) => r.kind);
    expect(kinds).toEqual(["like", "meh", "dislike"]);
    database.close();
  });

  it("turns foreign keys on, so the cascade rules actually fire", () => {
    // SQLite defaults foreign_keys to OFF and the setting is per-connection, so
    // forgetting this pragma makes every ON DELETE CASCADE in the schema inert.
    const database = openDatabase(":memory:");
    const [row] = database.query("PRAGMA foreign_keys").all() as { foreign_keys: number }[];
    expect(row?.foreign_keys).toBe(1);
    database.close();
  });
});
