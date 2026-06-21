import { buildCookieString } from "../cookie-attributes";
import type { ResolvedSessionConfig, SessionInstance } from "../types";

function parseCookie(cookieHeader: string, name: string): string | null {
  const entries = cookieHeader.split(";").map((s) => s.trim());
  for (const entry of entries) {
    const idx = entry.indexOf("=");
    if (idx === -1) continue;
    const key = entry.slice(0, idx).trim();
    if (key === name) return entry.slice(idx + 1).trim();
  }
  return null;
}

function generateId(): string {
  // Crypto-random UUID v4 via Bun's built-in
  return crypto.randomUUID();
}

/**
 * Ensures the sessions table exists in the SQLite database.
 * This is called lazily on first use so tests with :memory: DBs work without migrations.
 */
function ensureTable(client: { run: (sql: string) => void }): void {
  client.run(`
    CREATE TABLE IF NOT EXISTS fast_sessions (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )
  `);
}

export function databaseAdapter<TData extends Record<string, unknown>>(
  config: ResolvedSessionConfig,
): SessionInstance<TData> {
  // Extract the underlying Bun SQLite client from the drizzle instance
  // oxlint-disable-next-line typescript/no-explicit-any -- drizzle $client is typed differently per adapter
  const client = (config.db as any)?.$client as
    | {
        run: (sql: string) => void;
        query: (sql: string) => {
          get: (...args: unknown[]) => unknown;
          run: (...args: unknown[]) => void;
        };
      }
    | undefined;

  if (!client) {
    throw new Error(
      "database adapter requires a db instance. Pass { db: createDb(...) } to createSession().",
    );
  }

  let tableEnsured = false;

  function ensureOnce(): void {
    if (tableEnsured) return;
    // client is guaranteed defined here — the early throw above guards this path
    if (!client) return;
    ensureTable(client);
    tableEnsured = true;
  }

  return {
    config,

    // Expose db for test introspection (prefixed to signal internal use)
    // oxlint-disable-next-line typescript/no-explicit-any -- internal test access
    ...({ _db: config.db } as any),

    async get(request: Request): Promise<TData | null> {
      ensureOnce();
      const cookieHeader = request.headers.get("Cookie");
      if (!cookieHeader) return null;

      const sessionId = parseCookie(cookieHeader, config.cookieName);
      if (!sessionId) return null;

      const now = Math.floor(Date.now() / 1000);
      const row = client
        .query("SELECT data FROM fast_sessions WHERE id = ?1 AND expires_at > ?2")
        .get(sessionId, now) as { data: string } | undefined;

      if (!row) return null;

      try {
        return JSON.parse(row.data) as TData;
      } catch {
        return null;
      }
    },

    async set(response: Response, data: TData): Promise<void> {
      ensureOnce();
      const id = generateId();
      const now = Math.floor(Date.now() / 1000);
      const expiresAt = now + config.maxAge;

      client
        .query(
          "INSERT OR REPLACE INTO fast_sessions (id, data, expires_at, created_at) VALUES (?1, ?2, ?3, ?4)",
        )
        .run(id, JSON.stringify(data), expiresAt, now);

      const cookie = buildCookieString(config.cookieName, id, config);
      response.headers.set("Set-Cookie", cookie);
    },

    async destroy(response: Response, request?: Request): Promise<void> {
      ensureOnce();
      if (request) {
        const cookieHeader = request.headers.get("Cookie");
        if (cookieHeader) {
          const sessionId = parseCookie(cookieHeader, config.cookieName);
          if (sessionId) {
            client.query("DELETE FROM fast_sessions WHERE id = ?1").run(sessionId);
          }
        }
      }

      const cookie = buildCookieString(config.cookieName, "", config, 0);
      response.headers.set("Set-Cookie", cookie);
    },
  };
}
