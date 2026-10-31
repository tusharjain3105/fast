import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { LATEST_MIGRATION, schemaProblem } from "../../db/schema-check";

describe("schemaProblem()", () => {
  it("names the newest migration file", () => {
    const files = readdirSync(join(import.meta.dir, "..", "..", "db", "migrations"))
      .filter((name) => /^\d+_.*(?<!\.down)\.sql$/.test(name))
      .sort();
    expect(LATEST_MIGRATION).toBe(files.at(-1) ?? "");
  });

  it("explains a database that was never migrated, or is behind", () => {
    const empty = new Database(":memory:");
    expect(schemaProblem(empty, "app.db")).toContain("fast db:migrate");
    empty.exec(
      "CREATE TABLE _migrations (id INTEGER PRIMARY KEY, filename TEXT NOT NULL UNIQUE, applied_at TEXT NOT NULL)",
    );
    empty.run("INSERT INTO _migrations (filename, applied_at) VALUES ('0001_network.sql', 'x')");
    expect(schemaProblem(empty, "app.db")).toContain(LATEST_MIGRATION);
    empty.run("INSERT INTO _migrations (filename, applied_at) VALUES (?, 'x')", [LATEST_MIGRATION]);
    expect(schemaProblem(empty, "app.db")).toBeNull();
  });
});
