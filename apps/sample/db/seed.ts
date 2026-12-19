import type { Database } from "bun:sqlite";

// Run with: bun run db:seed   (or "Run seed" in Studio's Database panel)
export default function seed(db: Database): void {
  db.run("INSERT INTO todos (title, done) VALUES (?, ?)", ["Try Fast Studio", 0]);
  db.run("INSERT INTO todos (title, done) VALUES (?, ?)", ["Build something", 0]);
}
