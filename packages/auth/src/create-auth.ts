import type { ColumnDef } from "@fast/core/server";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins/email-otp";
import { magicLink as betterMagicLink } from "better-auth/plugins/magic-link";
import type { Elysia } from "elysia";

import { setActiveAuth } from "./active-auth";
import { createAuthState } from "./auth-state";
import { ConfigError } from "./errors";
import { createGuards } from "./guards";
import { migrateAuth } from "./migrate";
import { buildAuthSchema } from "./schema";
import type {
  AuthInstance,
  AuthPages,
  AuthProvider,
  CreateAuthConfig,
  EmailPasswordProvider,
  MagicLinkPayload,
  MagicLinkProvider,
  OtpPayload,
  OtpProvider,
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

/** Maps custom field defs to Better Auth's additionalFields config. */
function buildAdditionalFields(
  defs: Record<string, ColumnDef> | undefined,
): Record<string, { type: "string" | "number"; required: boolean }> | undefined {
  if (!defs) return undefined;
  const fields: Record<string, { type: "string" | "number"; required: boolean }> = {};
  for (const [name, def] of Object.entries(defs)) {
    const type = def.type === "integer" || def.type === "real" ? "number" : "string";
    fields[name] = { type, required: Boolean(def.notNull) };
  }
  return fields;
}

/**
 * Initialises a Better Auth instance from provider config.
 *
 * We defer initialisation to the first call so that `createAuth()` itself
 * remains synchronous and does not require a db connection at import time.
 */
// Return type is inferred — annotating as ReturnType<typeof betterAuth> causes a
// narrowing mismatch when the config object's literal shape is more specific than
// the generic BetterAuthOptions constraint. Let TypeScript infer the concrete type.
// oxlint-disable-next-line typescript/no-explicit-any -- Better Auth's inferred return type is complex
function initBetterAuth(config: CreateAuthConfig): any {
  const emailPasswordProvider = findEmailPasswordProvider(config.providers);

  const socialProviders = collectSocialProviders(config.providers);
  const plugins = collectAuthPlugins(config.providers);
  const customFieldDefs = extractCustomFieldDefs(config);
  const additionalFields = buildAdditionalFields(customFieldDefs);

  return betterAuth({
    // Off by default. Better Auth's telemetry is opt-out, and a framework must
    // not enrol its users' applications into a third party's collection on
    // their behalf without them choosing it. Callers who want it can set
    // telemetry: true on the Fast auth config.
    telemetry: { enabled: config.telemetry === true },
    secret: config.session.secret,
    baseURL: Bun.env.BETTER_AUTH_URL ?? Bun.env.APP_URL ?? "http://localhost:3000",
    // Mount auth routes at /auth/* — matches Fast's route conventions.
    basePath: "/auth",
    database: drizzleAdapter(config.db, {
      provider: "sqlite",
      schema: buildAuthSchema(customFieldDefs),
    }),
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
  });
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
export function createAuth(config: CreateAuthConfig): AuthInstance {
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
    session: { ...config.session, secret },
  };

  // Lazily initialised on first plugin mount to avoid requiring a DB at import time.
  let _betterAuth: ReturnType<typeof betterAuth> | null = null;

  // oxlint-disable-next-line typescript/no-explicit-any -- Better Auth's inferred return type is complex
  function getBetterAuth(): any {
    if (!_betterAuth) {
      _betterAuth = initBetterAuth(resolvedConfig);
    }
    return _betterAuth;
  }

  const { user, session, signedIn, loading } = createAuthState();

  const pages: AuthPages = {
    login: config.pages?.login ?? "/login",
    dashboard: config.pages?.dashboard ?? "/dashboard",
  };
  const guards = createGuards(pages);

  // Elysia plugin — runs migration then forwards all /auth/* requests to Better Auth.
  function plugin(app: Elysia): Elysia {
    // Auto-migrate auth tables on plugin mount when a db instance is provided.
    if (resolvedConfig.db) {
      migrateAuth(resolvedConfig.db, extractCustomFieldDefs(resolvedConfig));
    }
    const ba = getBetterAuth();
    // Disable Elysia's body parsing for auth routes so Better Auth receives
    // the original request with an unread body stream.
    // `type: "none"` is the correct option: it routes through Elysia's `if (content)`
    // branch where no case matches "none", leaving the body stream untouched.
    // `parse: "none"` looks equivalent but in dynamic mode (aot: false) the fallback
    // parser still fires (`if (body === void 0) switch(contentType)`), draining the
    // stream before our clone reaches Better Auth. Elysia v1.4 dropped `type` from
    // LocalHook types while keeping the runtime handling — hence the cast.
    // Cast to unknown then Elysia because the wildcard route inflates the
    // generic type parameters beyond what the declared return type expects.
    return app.all(
      "/auth/*",
      // Clone the request so Elysia's internals don't drain the body stream
      // before Better Auth reads it.
      ({ request }: { request: Request }) => ba.handler(request.clone()),
      // oxlint-disable-next-line typescript/no-explicit-any -- Elysia v1.4 omits `type` from LocalHook types but runtime still handles it
      { type: "none" } as any,
    ) as unknown as Elysia;
  }

  const instance: AuthInstance = {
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
