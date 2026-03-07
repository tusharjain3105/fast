import type { EmailPasswordOptions, EmailPasswordProvider } from "./types";

/**
 * Email/password provider with optional verification and password reset.
 *
 * Pass the result into createAuth({ providers: [emailPassword()] }).
 */
export function emailPassword(options: EmailPasswordOptions = {}): EmailPasswordProvider {
  return { type: "emailPassword", options };
}
