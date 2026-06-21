import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { ConfigError } from "../errors";

export function postgresAdapter<TSchema extends Record<string, unknown>>(
  url: string | undefined,
  schema: TSchema,
) {
  const connectionUrl = url ?? Bun.env.DATABASE_URL;
  if (!connectionUrl) {
    throw new ConfigError(
      "Postgres adapter requires a connection URL. " +
        "Pass url to createDb() or set the DATABASE_URL environment variable.",
    );
  }
  const client = postgres(connectionUrl);
  return drizzle(client, { schema });
}
