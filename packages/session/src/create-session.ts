import { cookieAdapter } from "./adapters/cookie";
import { databaseAdapter } from "./adapters/database";
import { ConfigError } from "./errors";
import type { ResolvedSessionConfig, SameSite, SessionConfig, SessionInstance } from "./types";

const VALID_SAME_SITES: SameSite[] = ["strict", "lax", "none"];
const COOKIE_NAME = "fast_session";

export function createSession<TData extends Record<string, unknown> = Record<string, unknown>>(
  config: SessionConfig,
): SessionInstance<TData> {
  if (!config.secret || config.secret.length < 32) {
    throw new ConfigError(
      "Session secret must be at least 32 characters long. Use a strong, random string.",
    );
  }

  const sameSite: SameSite = config.sameSite ?? "lax";
  if (!VALID_SAME_SITES.includes(sameSite)) {
    throw new ConfigError(
      `Invalid sameSite value "${sameSite}". Must be one of: strict, lax, none.`,
    );
  }

  const resolved: ResolvedSessionConfig = {
    adapter: config.adapter,
    secret: config.secret,
    maxAge: config.maxAge ?? 604800,
    // Auto-enable secure in production unless explicitly overridden
    secure: config.secure ?? Bun.env.NODE_ENV === "production",
    sameSite,
    cookieName: COOKIE_NAME,
    db: config.db,
  };

  if (config.adapter === "database") {
    return databaseAdapter<TData>(resolved);
  }

  return cookieAdapter<TData>(resolved);
}
