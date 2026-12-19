import type { ColumnDef } from "@fast/core/server";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { magicLink as betterMagicLink } from "better-auth/plugins/magic-link";

import { authEndpoint, normalizeAuthBasePath, setActiveAuth } from "./active-auth";
import { createAuthState } from "./auth-state";
import { ConfigError } from "./errors";
import { createGuards } from "./guards";
import { buildAdditionalFields, resolveAuthDatabase, runAuthMigrations } from "./migrate";
import type {
  AuthPages,
  AuthProvider,
  AuthRouteHost,
  CreateAuthConfig,
  EmailPasswordProvider,
  MagicLinkPayload,
  MagicLinkProvider,
  OtpPayload,
  OtpProvider,
  ServerAuthInstance,
  SessionAccount,
} from "./types";

const MIN_SECRET_LENGTH = 32;

function isProduction(): boolean {
  return Bun.env.NODE_ENV === "production";
}

function findEmailPasswordProvider(providers: AuthProvider[]): EmailPasswordProvider | undefined {
  return providers.find((p): p is EmailPasswordProvider => p.type === "emailPassword");
}

/** Normalises configured providers into UI-facing ids (email/google/magicLink/otp/...). */
function listProviderIds(providers: AuthProvider[]): string[] {
  const ids: string[] = [];
  for (const provider of providers) {
    if (provider.type === "emailPassword") ids.push("email");
    else if (provider.type === "oauth") ids.push(provider.provider);
    else if (provider.type === "magicLink") ids.push("magicLink");
    else if (provider.type === "otp") ids.push("otp");
  }
  return ids;
}

function findMagicLinkProvider(providers: AuthProvider[]): MagicLinkProvider | undefined {
  return providers.find((p): p is MagicLinkProvider => p.type === "magicLink");
}

function findOtpProvider(providers: AuthProvider[]): OtpProvider | undefined {
  return providers.find((p): p is OtpProvider => p.type === "otp");
}

/**
 * Bridges a magic-link provider to Better Auth's sendMagicLink callback. When no
 * transport is configured, logs the link to the console (dev simulated delivery).
 */
function resolveMagicLinkTransport(
  provider: MagicLinkProvider,
): (data: MagicLinkPayload) => Promise<void> {
  return async (data) => {
    if (provider.sendMagicLink) {
      await provider.sendMagicLink(data);
      return;
    }
    console.log(`[fast/auth] Magic link for ${data.email}: ${data.url}`);
  };
}

/**
 * Bridges an OTP provider to Better Auth's sendVerificationOTP callback. When no
 * transport is configured, logs the code to the console (dev simulated delivery).
 */
function resolveOtpTransport(provider: OtpProvider): (data: OtpPayload) => Promise<void> {
  return async (data) => {
    if (provider.sendOTP) {
      await provider.sendOTP(data);
      return;
    }
    console.log(`[fast/auth] OTP for ${data.email} (${data.type}): ${data.otp}`);
  };
}

/**
 * In production, a passwordless provider with no transport would silently fail to
 * deliver. Fail fast at createAuth() time instead. In dev the console fallback is
 * intentional, so this is a no-op.
 */
function validatePasswordlessTransports(providers: AuthProvider[]): void {
  if (!isProduction()) return;
  for (const provider of providers) {
    if (provider.type === "magicLink" && !provider.sendMagicLink) {
      throw new ConfigError("magicLink provider requires a sendMagicLink transport in production.");
    }
    if (provider.type === "otp" && !provider.sendOTP) {
      throw new ConfigError("otp provider requires a sendOTP transport in production.");
    }
  }
}

/** Builds the Better Auth plugin list for configured passwordless providers. */
// oxlint-disable-next-line typescript/no-explicit-any -- Better Auth plugin return types are heterogeneous
function collectAuthPlugins(providers: AuthProvider[]): any[] {
  // oxlint-disable-next-line typescript/no-explicit-any -- see above
  const plugins: any[] = [];

  const magicLinkProvider = findMagicLinkProvider(providers);
  if (magicLinkProvider) {
    plugins.push(betterMagicLink({ sendMagicLink: resolveMagicLinkTransport(magicLinkProvider) }));
  }

  const otpProvider = findOtpProvider(providers);
  if (otpProvider) {
    plugins.push(emailOTP({ sendVerificationOTP: resolveOtpTransport(otpProvider) }));
  }

  return plugins;
}

/**
 * Builds Better Auth's `socialProviders` config from OAuth providers. Returns
 * undefined when none are configured so Better Auth skips social routes.
 */
function collectSocialProviders(
  providers: AuthProvider[],
  // oxlint-disable-next-line typescript/no-explicit-any -- Better Auth's SocialProviders shape is keyed/complex
): Record<string, any> | undefined {
  // oxlint-disable-next-line typescript/no-explicit-any -- see above
  const social: Record<string, any> = {};
  for (const provider of providers) {
    if (provider.type !== "oauth") continue;
    social[provider.provider] = {
      clientId: provider.clientId,
      clientSecret: provider.clientSecret,
      ...(provider.scopes ? { scope: provider.scopes } : {}),
    };
  }
  return Object.keys(social).length > 0 ? social : undefined;
}

/** Extracts custom user-field column defs from config.user.fields. */
function extractCustomFieldDefs(config: CreateAuthConfig): Record<string, ColumnDef> | undefined {
  const fields = config.user?.fields;
  if (!fields || Object.keys(fields).length === 0) return undefined;
  const defs: Record<string, ColumnDef> = {};
  for (const [name, builder] of Object.entries(fields)) {
    defs[name] = builder.def;
  }
  return defs;
}

/**
 * Builds the Better Auth options from provider config. The same options drive
 * both the instance and its migrations, so the tables match what it queries.
 */
function buildBetterAuthOptions(config: CreateAuthConfig): BetterAuthOptions {
  const emailPasswordProvider = findEmailPasswordProvider(config.providers);

  const socialProviders = collectSocialProviders(config.providers);
  const plugins = collectAuthPlugins(config.providers);
  const customFieldDefs = extractCustomFieldDefs(config);
  const additionalFields = buildAdditionalFields(
    customFieldDefs,
    config.user?.clientWritableFields,
  );

  return {
    // Off by default. Better Auth's telemetry is opt-out, and a framework must
    // not enrol its users' applications into a third party's collection on
    // their behalf without them choosing it. Callers who want it can set
    // telemetry: true on the Fast auth config.
    telemetry: { enabled: config.telemetry === true },
    secret: config.session.secret,
    baseURL: Bun.env.BETTER_AUTH_URL ?? Bun.env.APP_URL ?? "http://localhost:3000",
    // Mount auth routes at /auth/* — matches Fast's route conventions.
    basePath: config.basePath ?? "/auth",
    // Better Auth's built-in bun:sqlite support. No db falls back to its in-memory store.
    ...(config.db ? { database: resolveAuthDatabase(config.db) } : {}),
    // Custom user fields (config.user.fields) so Better Auth reads/writes them.
    ...(additionalFields ? { user: { additionalFields } } : {}),
    // Social/OAuth routes register only when at least one provider is configured.
    ...(socialProviders ? { socialProviders } : {}),
    // Magic-link / email-OTP plugins register only when configured.
    ...(plugins.length > 0 ? { plugins } : {}),
    emailAndPassword: {
      enabled: emailPasswordProvider !== undefined,
      requireEmailVerification: emailPasswordProvider?.options.verification ?? false,
      // Password reset requires a sendResetPassword callback — callers should
      // configure email transport via Better Auth plugins for production use.
      sendResetPassword: emailPasswordProvider?.options.resetPassword
        ? async (_payload: unknown) => {
            // No-op by default; callers override via Better Auth plugin config.
          }
        : undefined,
    },
    // Wire sign-in / sign-out lifecycle callbacks when provided.
    // Better Auth's after hook is a single function — we dispatch by path internally.
    hooks: config.callbacks
      ? {
          // oxlint-disable-next-line typescript/no-explicit-any -- Better Auth middleware context shape
          after: async (context: any) => {
            const path: string = context?.path ?? "";
            if (path === "/sign-in/email" && config.callbacks?.onSignIn && context.context?.user) {
              await config.callbacks.onSignIn(context.context.user);
            }
            if (path === "/sign-out" && config.callbacks?.onSignOut && context.context?.user) {
              await config.callbacks.onSignOut(context.context.user);
            }
          },
        }
      : undefined,
  };
}

/**
 * Creates a Fast Auth instance wrapping Better Auth.
 *
 * ```ts
 * import { createAuth } from 'fast/auth'
 *
 * export const auth = createAuth({
 *   providers: [emailPassword({ verification: true, resetPassword: true })],
 *   session: { adapter: 'cookie', secret: Bun.env.AUTH_SECRET },
 * })
 *
 * app.use(auth.plugin)
 * ```
 */
export function createAuth(config: CreateAuthConfig): ServerAuthInstance {
  const secret = config.session.secret ?? Bun.env.AUTH_SECRET ?? "";

  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new ConfigError(
      `Auth secret must be at least ${MIN_SECRET_LENGTH} characters long. ` +
        "Set AUTH_SECRET env var or pass session.secret in createAuth() config.",
    );
  }

  // Fail fast if a passwordless provider lacks a transport in production.
  validatePasswordlessTransports(config.providers);

  // Resolve the secret into the config so internal code always reads from one place.
  const resolvedConfig: CreateAuthConfig = {
    ...config,
    basePath: normalizeAuthBasePath(config.basePath),
    session: { ...config.session, secret },
  };

  // Lazily initialised on first plugin mount to avoid requiring a DB at import time.
  let _options: BetterAuthOptions | null = null;
  let _betterAuth: ReturnType<typeof betterAuth> | null = null;

  function getOptions(): BetterAuthOptions {
    _options ??= buildBetterAuthOptions(resolvedConfig);
    return _options;
  }

  function getBetterAuth(): ReturnType<typeof betterAuth> {
    _betterAuth ??= betterAuth(getOptions());
    return _betterAuth;
  }

  const { user, session, signedIn, loading } = createAuthState();

  const pages: AuthPages = {
    login: config.pages?.login ?? "/login",
    dashboard: config.pages?.dashboard ?? "/dashboard",
  };
  const guards = createGuards(pages);

  // One migration per instance, however many apps mount the plugin.
  let _ready: Promise<void> | null = null;

  function ready(): Promise<void> {
    _ready ??= startMigration();
    return _ready;
  }

  function startMigration(): Promise<void> {
    if (!resolvedConfig.db) return Promise.resolve();
    const migration = runAuthMigrations(getOptions());
    // Logged once at startup; each auth request that awaits it still fails with a 500.
    migration.catch((cause: unknown) => {
      console.error("@fast/auth: auth table migration failed", cause);
    });
    return migration;
  }

  // Elysia plugin: starts the migration, then forwards all /auth/* requests to Better Auth.
  function plugin<T extends AuthRouteHost>(app: T): T {
    // Better Auth's migrator is async, so mounting starts it and every auth
    // request waits for it: the tables exist before the first one is answered.
    const migrated = ready();
    const ba = getBetterAuth();
    // Disable Elysia's body parsing for auth routes so Better Auth receives
    // the original request with an unread body stream.
    // `type: "none"` is the correct option: it routes through Elysia's `if (content)`
    // branch where no case matches "none", leaving the body stream untouched.
    // `parse: "none"` looks equivalent but in dynamic mode (aot: false) the fallback
    // parser still fires (`if (body === void 0) switch(contentType)`), draining the
    // stream before our clone reaches Better Auth.
    app.all(
      authEndpoint(resolvedConfig.basePath, "/*"),
      // Clone the request so Elysia's internals don't drain the body stream
      // before Better Auth reads it.
      async ({ request }: { request: Request }) => {
        const forwarded = request.clone();
        await migrated;
        return ba.handler(forwarded);
      },
      { type: "none" },
    );
    return app;
  }

  const instance = {
    basePath: resolvedConfig.basePath,
    async handler(request: Request): Promise<Response> {
      await ready();
      return getBetterAuth().handler(request);
    },
    async getSessionWithHeaders(
      request: Request,
    ): Promise<{ response: SessionAccount; headers: Headers }> {
      await ready();
      return getBetterAuth().api.getSession({ headers: request.headers, returnHeaders: true });
    },
    async getSession(request: Request): Promise<SessionAccount> {
      await ready();
      return getBetterAuth().api.getSession({
        headers: request.headers,
        query: { disableRefresh: true, disableCookieCache: true },
      });
    },
    plugin,
    providers: listProviderIds(config.providers),
    user,
    session,
    signedIn,
    loading,
    required: guards.required,
    guest: guards.guest,
    role: guards.role,
    plan: guards.plan,
  };

  // Register as the active instance so prop-free UI components can find it.
  setActiveAuth(instance);

  return instance;
}
