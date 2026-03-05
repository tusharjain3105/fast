import type { ResolvedSessionConfig } from "./types";

/**
 * Builds the Set-Cookie header value for a given cookie name and value.
 * httpOnly is always forced to true. sameSite and secure come from config.
 */
export function buildCookieString(
  name: string,
  value: string,
  config: ResolvedSessionConfig,
  maxAge?: number,
): string {
  const age = maxAge ?? config.maxAge;
  const sameSite = config.sameSite.charAt(0).toUpperCase() + config.sameSite.slice(1);

  const parts = [
    `${name}=${value}`,
    `Max-Age=${age}`,
    `Path=/`,
    `HttpOnly`,
    `SameSite=${sameSite}`,
  ];

  if (config.secure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}
