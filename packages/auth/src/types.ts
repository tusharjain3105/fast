import type { Computed, State } from "@fast/core";
import type { Elysia } from "elysia";

// ---------------------------------------------------------------------------
// Provider types
// ---------------------------------------------------------------------------

export interface EmailPasswordOptions {
  /** Send a verification email on sign-up. Default: false. */
  verification?: boolean;
  /** Enable the password reset flow. Default: false. */
  resetPassword?: boolean;
}

export interface EmailPasswordProvider {
  type: "emailPassword";
  options: EmailPasswordOptions;
}

export type AuthProvider = EmailPasswordProvider;

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export interface AuthSessionConfig {
  adapter: "cookie";
  /** Must be at least 32 characters. Also read from AUTH_SECRET env var. */
  secret: string;
}

export interface CreateAuthCallbacks {
  onSignIn?: (user: AuthUser) => Promise<void> | void;
  onSignOut?: (user: AuthUser) => Promise<void> | void;
}

export interface CreateAuthConfig {
  providers: AuthProvider[];
  session: AuthSessionConfig;
  callbacks?: CreateAuthCallbacks;
  // biome-ignore lint/suspicious/noExplicitAny: drizzle db instance type varies
  db?: any;
}

// ---------------------------------------------------------------------------
// Domain models
// ---------------------------------------------------------------------------

export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthSession {
  id: string;
  userId: string;
  expiresAt: Date;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Returned instance
// ---------------------------------------------------------------------------

export interface AuthInstance {
  /** Elysia plugin — mount with app.use(auth.plugin) to register all auth routes. */
  plugin: (app: Elysia) => Elysia;
  /** Reactive current user — null when not signed in. Client-only. */
  user: State<AuthUser | null>;
  /** Reactive current session — null when not signed in. Client-only. */
  session: State<AuthSession | null>;
  /** Derived boolean — true when user is non-null. */
  signedIn: Computed<boolean>;
  /** True while the initial session check is in flight on page load. */
  loading: State<boolean>;
}
