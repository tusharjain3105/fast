import type { Database } from "bun:sqlite";

export type SameSite = "strict" | "lax" | "none";

/** The shape of `createDb`'s handle from @fast/core/server, without depending on core. */
export interface SessionDbHandle {
  readonly _db: Database;
}

export type SessionDatabase = Database | SessionDbHandle;

export interface SessionConfig {
  adapter: "cookie" | "database";
  secret: string;
  maxAge?: number;
  secure?: boolean;
  sameSite?: SameSite;
  /** Database adapter only: a bun:sqlite Database, or the handle `createDb` returns. */
  db?: SessionDatabase;
}

export interface ResolvedSessionConfig {
  adapter: "cookie" | "database";
  secret: string;
  maxAge: number;
  secure: boolean;
  sameSite: SameSite;
  cookieName: string;
  db?: SessionDatabase;
}

export interface SessionInstance<TData extends Record<string, unknown> = Record<string, unknown>> {
  config: ResolvedSessionConfig;
  get(request: Request): Promise<TData | null>;
  set(response: Response, data: TData): Promise<void>;
  destroy(response: Response, request?: Request): Promise<void>;
}
