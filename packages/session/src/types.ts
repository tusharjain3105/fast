export type SameSite = "strict" | "lax" | "none";

export interface SessionConfig {
  adapter: "cookie" | "database";
  secret: string;
  maxAge?: number;
  secure?: boolean;
  sameSite?: SameSite;
  /** Database adapter only — a fast/db DbInstance */
  // oxlint-disable-next-line typescript/no-explicit-any -- generic DB instance type
  db?: any;
}

export interface ResolvedSessionConfig {
  adapter: "cookie" | "database";
  secret: string;
  maxAge: number;
  secure: boolean;
  sameSite: SameSite;
  cookieName: string;
  // oxlint-disable-next-line typescript/no-explicit-any -- generic DB instance type
  db?: any;
}

export interface SessionInstance<TData extends Record<string, unknown> = Record<string, unknown>> {
  config: ResolvedSessionConfig;
  get(request: Request): Promise<TData | null>;
  set(response: Response, data: TData): Promise<void>;
  destroy(response: Response, request?: Request): Promise<void>;
}
