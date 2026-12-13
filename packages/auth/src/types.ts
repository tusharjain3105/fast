import type { Database } from "bun:sqlite";

import type { Computed, State } from "@fast/core";
import type { ColumnBuilder, DbInstance } from "@fast/core/server";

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

/** Social/OAuth providers supported via Better Auth's built-in socialProviders. */
export type OAuthProviderId = "google" | "github" | "discord" | "twitter" | "apple" | "microsoft";

export interface OAuthOptions {
  clientId: string;
  clientSecret: string;
  /** Extra OAuth scopes beyond the provider defaults. */
  scopes?: string[];
}

export interface OAuthProvider {
  type: "oauth";
  provider: OAuthProviderId;
  clientId: string;
  clientSecret: string;
  scopes?: string[];
}

/** Payload handed to a magic-link transport. */
export interface MagicLinkPayload {
  email: string;
  url: string;
  token: string;
}

export interface MagicLinkOptions {
  /** Deliver the magic link. Omit in dev to log the link to the console. */
  sendMagicLink?: (data: MagicLinkPayload) => void | Promise<void>;
}

export interface MagicLinkProvider {
  type: "magicLink";
  sendMagicLink?: (data: MagicLinkPayload) => void | Promise<void>;
}

export type OtpVia = "email" | "sms";

/** Payload handed to an OTP transport. */
export interface OtpPayload {
  email: string;
  otp: string;
  type: string;
}

export interface OtpOptions {
  /** Delivery channel. Default: "email". */
  via?: OtpVia;
  /** Deliver the code. Omit in dev to log the code to the console. */
  sendOTP?: (data: OtpPayload) => void | Promise<void>;
}

export interface OtpProvider {
  type: "otp";
  via: OtpVia;
  sendOTP?: (data: OtpPayload) => void | Promise<void>;
}

export type AuthProvider = EmailPasswordProvider | OAuthProvider | MagicLinkProvider | OtpProvider;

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

/** Redirect targets used by route guards. */
export interface AuthPages {
  login: string;
  dashboard: string;
}

/** Extends the user table with custom columns (e.g. role, plan, companyId). */
export interface UserModelConfig {
  /** For email signup, a required server-owned field needs a string or numeric literal default. */
  fields?: Record<string, ColumnBuilder>;
  /**
   * Custom fields a client may set through sign-up and update-user. Every other custom
   * field is server-only, because requireRole and requirePlan trust these columns.
   */
  clientWritableFields?: string[];
}

/** A bun:sqlite Database, or the handle `createDb` from @fast/core/server returns. */
export type AuthDatabase = Database | DbInstance;

export interface CreateAuthConfig {
  /** HTTP mount point. Defaults to /auth for existing applications. */
  basePath?: string;
  providers: AuthProvider[];
  session: AuthSessionConfig;
  callbacks?: CreateAuthCallbacks;
  /** Override guard redirect targets. Defaults: /login and /dashboard. */
  pages?: Partial<AuthPages>;
  /** Extend the user model with custom fields. */
  user?: UserModelConfig;
  /**
   * Send anonymous usage telemetry to Better Auth. Off unless set to true:
   * a framework should not enrol its users' apps into third-party collection
   * on their behalf. Note this controls sending only. @better-auth/telemetry
   * and @better-auth/core (which depends on @opentelemetry/semantic-conventions)
   * are hard dependencies of better-auth and stay installed either way.
   */
  telemetry?: boolean;
  /**
   * Where Better Auth stores users and sessions: a bun:sqlite Database or the
   * handle `createDb` returns. Its tables are created on first use. Omitted,
   * Better Auth uses its in-memory store, which is lost on restart.
   */
  db?: AuthDatabase;
}

// ---------------------------------------------------------------------------
// Route guards
// ---------------------------------------------------------------------------

/** Context a guard reads — session/user are populated earlier in the pipeline. */
export interface GuardRequestContext {
  request: Request;
  session?: unknown;
  user?: { role?: string; plan?: string; [key: string]: unknown } | null;
}

/** A guard short-circuits with a Response, or returns undefined to proceed. */
export type Guard = (ctx: GuardRequestContext) => Response | undefined;

export interface AuthGuards {
  required: Guard;
  guest: Guard;
  role: (role: string) => Guard;
  plan: (plan: string) => Guard;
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
  // Custom fields (config.user.fields) are accessible here; strong per-field
  // typing via a generic is deferred (see PRD-23 out-of-scope notes).
  [key: string]: unknown;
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

export type AuthFormClient = Pick<AuthInstance, "providers" | "user" | "session" | "basePath">;

/** Route registration used by the optional Elysia adapter. */
export interface AuthRouteHost {
  all(
    path: string,
    handler: (ctx: { request: Request }) => Promise<Response>,
    options: {},
  ): unknown;
}

export type SessionAccount = { user: AuthUser; session: AuthSession } | null;

export interface AuthInstance {
  /** HTTP path used by the client forms. Defaults to /auth. */
  basePath?: string;
  /** Elysia plugin — mount with app.use(auth.plugin) to register all auth routes. */
  plugin: <T extends AuthRouteHost>(app: T) => T;
  /** Configured provider ids ("email", "google", "magicLink", "otp", ...) for UI filtering. */
  providers: string[];
  /** Reactive current user — null when not signed in. Client-only. */
  user: State<AuthUser | null>;
  /** Reactive current session — null when not signed in. Client-only. */
  session: State<AuthSession | null>;
  /** Derived boolean — true when user is non-null. */
  signedIn: Computed<boolean>;
  /** True while the initial session check is in flight on page load. */
  loading: State<boolean>;
  /** Route guard: redirect to login when no session. */
  required: Guard;
  /** Route guard: redirect to dashboard when a session exists. */
  guest: Guard;
  /** Route guard factory: 401 unless user.role matches. */
  role: (role: string) => Guard;
  /** Route guard factory: 402 unless user.plan matches. */
  plan: (plan: string) => Guard;
}

/** Auth instance returned by createAuth, including the Fetch server integration. */
export interface ServerAuthInstance extends AuthInstance {
  handler(request: Request): Promise<Response>;
  getSession(request: Request): Promise<SessionAccount>;
  getSessionWithHeaders(request: Request): Promise<{ response: SessionAccount; headers: Headers }>;
}
