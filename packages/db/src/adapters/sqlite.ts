import { Database } from "bun:sqlite";

import { drizzle } from "drizzle-orm/bun-sqlite";

export function sqliteAdapter<TSchema extends Record<string, unknown>>(
  url: string,
  schema: TSchema,
) {
  const client = new Database(url);
  return drizzle(client, { schema });
}
