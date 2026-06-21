import type { Computed, State } from "@fast/core";
import { compute, state } from "@fast/core";

import type { AuthSession, AuthUser } from "./types";

export interface AuthState {
  user: State<AuthUser | null>;
  session: State<AuthSession | null>;
  signedIn: Computed<boolean>;
  loading: State<boolean>;
}

/**
 * Creates the reactive auth state primitives.
 *
 * On the server, all values read as null/false — subscriptions are no-ops in
 * SSR mode (enforced by state() / compute() internals).
 */
export function createAuthState(): AuthState {
  const user = state<AuthUser | null>(null);
  const session = state<AuthSession | null>(null);
  const loading = state<boolean>(false);

  // Derived: true when a user object is present.
  const signedIn = compute<boolean>(() => user.value !== null);

  return { user, session, signedIn, loading };
}
