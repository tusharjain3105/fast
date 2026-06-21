import type { Database } from "bun:sqlite";

export default function seed(db: Database): void {
  db.run("INSERT OR IGNORE INTO users (email) VALUES (?)", ["ada@example.com"]);
}
