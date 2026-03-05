import { postgresAdapter } from "./adapters/postgres";
import { sqliteAdapter } from "./adapters/sqlite";
import { ConfigError } from "./errors";

type Adapter = "sqlite" | "postgres" | "mysql";

export interface CreateDbConfig<TSchema extends Record<string, unknown>> {
  /** Database adapter. Defaults to 'sqlite'. Overridden by DB_ADAPTER env var. */
  adapter?: Adapter;
  schema?: TSchema;
  /** Connection URL. Overridden by DATABASE_URL env var. */
  url?: string;
}

export function createDb<TSchema extends Record<string, unknown>>(
  config: CreateDbConfig<TSchema> = {},
) {
  // Precedence: explicit config > environment variable > adapter default
  const adapter: string = config.adapter ?? (Bun.env.DB_ADAPTER as Adapter | undefined) ?? "sqlite";
  const url = config.url ?? Bun.env.DATABASE_URL;
  const schema = (config.schema ?? {}) as TSchema;

  if (adapter === "sqlite") {
    const resolvedUrl = url ?? (Bun.env.NODE_ENV === "test" ? ":memory:" : "./dev.db");
    return sqliteAdapter(resolvedUrl, schema);
  }

  if (adapter === "postgres") {
    return postgresAdapter(url, schema);
  }

  if (adapter === "mysql") {
    throw new ConfigError(
      "MySQL adapter is not yet implemented. Install mysql2 and configure the mysql adapter.",
    );
  }

  // Runtime guard for arbitrary env var values beyond the Adapter union
  throw new ConfigError(
    `Unrecognised adapter "${adapter}". Valid values are: sqlite, postgres, mysql.`,
  );
}
