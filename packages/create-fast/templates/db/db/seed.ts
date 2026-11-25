import type { Database } from "bun:sqlite";

// Run with: bun run db:seed   (or "Run seed" in Studio's Database panel)
// The id and createdAt columns fill themselves in from their defaults.
export default function seed(db: Database): void {
  db.run("INSERT INTO todos (title) VALUES (?)", ["Try Fast Studio"]);
  db.run("INSERT INTO todos (title) VALUES (?)", ["Build something"]);
}
