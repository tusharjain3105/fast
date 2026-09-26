// Structural rather than imported from elysia: @fast/core/server re-exports these,
// and an app that never installs Elysia still has to type-check that barrel.
interface DerivingApp {
  derive: (...args: never[]) => unknown;
}

/**
 * deriveUser — Elysia plugin factory.
 *
 * Accepts a getUser function that receives the parsed session object and returns
 * a user (or null). Attaches ctx.user to every downstream handler via .derive().
 *
 * Usage:
 *   app.use(deriveUser(async (session) => db.users.find(session.userId)))
 */
export function deriveUser<T>(
  getUser: (session: Record<string, unknown>) => T | null | Promise<T | null>,
): <A extends DerivingApp>(app: A) => A {
  return <A extends DerivingApp>(app: A): A =>
    // oxlint-disable-next-line typescript/no-explicit-any -- Elysia context types are too narrow to express generically here
    (app as any).derive(async ({ cookie }: { cookie: Record<string, any> }) => {
      // oxlint-disable-next-line typescript/no-explicit-any -- cookie value may be object or string
      const sessionValue = cookie?.session?.value as any;
      if (sessionValue == null) return { user: null as T | null };
      try {
        // Elysia auto-parses JSON cookie values; if it's already an object use it directly.
        const session: Record<string, unknown> =
          typeof sessionValue === "object"
            ? sessionValue
            : (JSON.parse(decodeURIComponent(sessionValue as string)) as Record<string, unknown>);
        const user = await getUser(session);
        return { user };
      } catch {
        // Malformed session — treat as unauthenticated rather than crashing.
        return { user: null as T | null };
      }
    }) as unknown as A;
}

// ---------------------------------------------------------------------------
// Accept-Language parser
// ---------------------------------------------------------------------------

/**
 * Parses an Accept-Language header value into the highest-priority BCP-47
 * locale tag. Returns "en" as a safe default when the header is absent,
 * empty, or only contains a wildcard.
 *
 * Spec: https://www.rfc-editor.org/rfc/rfc9110#field.accept-language
 */
function parseAcceptLanguage(header: string | undefined): string {
  if (!header) return "en";

  const locales = header.split(",").map((entry) => {
    const trimmed = entry.trim();
    const semiIdx = trimmed.indexOf(";q=");
    const tag = semiIdx === -1 ? trimmed : trimmed.slice(0, semiIdx).trim();
    const quality = semiIdx === -1 ? 1.0 : parseFloat(trimmed.slice(semiIdx + 3));
    return { tag, quality: Number.isNaN(quality) ? 0 : quality };
  });

  locales.sort((a, b) => b.quality - a.quality);
  const best = locales[0]?.tag;
  if (!best || best === "*") return "en";
  return best;
}

/**
 * deriveLocale — Elysia plugin factory.
 *
 * Parses the Accept-Language request header and attaches ctx.locale as a
 * BCP-47 locale string to every downstream handler via .derive().
 *
 * Usage:
 *   app.use(deriveLocale())
 */
export function deriveLocale(): <A extends DerivingApp>(app: A) => A {
  return <A extends DerivingApp>(app: A): A =>
    // oxlint-disable-next-line typescript/no-explicit-any -- Elysia context types are too narrow to express generically here
    (app as any).derive(({ headers }: { headers: Record<string, string | undefined> }) => {
      const locale = parseAcceptLanguage(headers["accept-language"]);
      return { locale };
    }) as unknown as A;
}
