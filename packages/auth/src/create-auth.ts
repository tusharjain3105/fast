import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { Elysia } from "elysia";
import { createAuthState } from "./auth-state";
import { ConfigError } from "./errors";
import { migrateAuth } from "./migrate";
import { authSchema } from "./schema";
import type { AuthInstance, AuthProvider, CreateAuthConfig, EmailPasswordProvider } from "./types";

const MIN_SECRET_LENGTH = 32;

function findEmailPasswordProvider(providers: AuthProvider[]): EmailPasswordProvider | undefined {
  return providers.find((p): p is EmailPasswordProvider => p.type === "emailPassword");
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
// biome-ignore lint/suspicious/noExplicitAny: Better Auth's inferred return type is complex
function initBetterAuth(config: CreateAuthConfig): any {
  const emailPasswordProvider = findEmailPasswordProvider(config.providers);

  return betterAuth({
    secret: config.session.secret,
    baseURL: Bun.env.BETTER_AUTH_URL ?? Bun.env.APP_URL ?? "http://localhost:3000",
    // Mount auth routes at /auth/* — matches Fast's route conventions.
    basePath: "/auth",
    database: drizzleAdapter(config.db, { provider: "sqlite", schema: authSchema }),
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
          // biome-ignore lint/suspicious/noExplicitAny: Better Auth middleware context shape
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

  // Resolve the secret into the config so internal code always reads from one place.
  const resolvedConfig: CreateAuthConfig = {
    ...config,
    session: { ...config.session, secret },
  };

  // Lazily initialised on first plugin mount to avoid requiring a DB at import time.
  let _betterAuth: ReturnType<typeof betterAuth> | null = null;

  // biome-ignore lint/suspicious/noExplicitAny: Better Auth's inferred return type is complex
  function getBetterAuth(): any {
    if (!_betterAuth) {
      _betterAuth = initBetterAuth(resolvedConfig);
    }
    return _betterAuth;
  }

  const { user, session, signedIn, loading } = createAuthState();

  // Elysia plugin — runs migration then forwards all /auth/* requests to Better Auth.
  function plugin(app: Elysia): Elysia {
    // Auto-migrate auth tables on plugin mount when a db instance is provided.
    if (resolvedConfig.db) {
      migrateAuth(resolvedConfig.db);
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
      // biome-ignore lint/suspicious/noExplicitAny: Elysia v1.4 omits `type` from LocalHook types but runtime still handles it
      { type: "none" } as any,
    ) as unknown as Elysia;
  }

  return { plugin, user, session, signedIn, loading };
}
