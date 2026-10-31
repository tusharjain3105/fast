import type { Database } from "bun:sqlite";

/** The newest file in db/migrations; a test keeps the two in step. */
export const LATEST_MIGRATION = "0013_indexes.sql";

/** Why the database at `url` cannot serve this build, or null when it is current. */
export function schemaProblem(database: Database, url: string): string | null {
  const hasTable = database
    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_migrations'")
    .get();
  if (hasTable === null) {
    return `The database at ${url} has no schema. Run \`fast db:migrate\` (and \`fast db:seed\` for the timetable) before starting.`;
  }
  const applied = database
    .query("SELECT 1 FROM _migrations WHERE filename = ?")
    .get(LATEST_MIGRATION);
  if (applied === null) {
    return `The database at ${url} is behind this build (it lacks ${LATEST_MIGRATION}). Run \`fast db:migrate\` before starting.`;
  }
  return null;
}
