// Where `fast studio` listens. Loopback unless the user asks for another interface twice:
// once with --host and once with --unsafe-host, because the token is then the only guard.

export const DEFAULT_STUDIO_PORT = 4700;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export type BindHost =
  { ok: true; host: string; warning: string | null } | { ok: false; error: string };

export function resolveBindHost(o: { host?: string; unsafeHost?: boolean }): BindHost {
  // Bun binds "::1", not "[::1]"; the brackets belong only in a URL.
  const given = o.host ?? "127.0.0.1";
  const host = given.startsWith("[") && given.endsWith("]") ? given.slice(1, -1) : given;
  if (LOOPBACK_HOSTS.has(host)) {
    return { ok: true, host: Object.is(host, "localhost") ? "127.0.0.1" : host, warning: null };
  }
  if (o.unsafeHost !== true) {
    return {
      ok: false,
      error:
        `fast studio binds 127.0.0.1 only. Studio can edit this app and run its commands, so ` +
        `listening on ${host} lets anyone who can reach it and has the token do the same. ` +
        `Pass --unsafe-host as well if you mean it.`,
    };
  }
  return {
    ok: true,
    host,
    warning:
      `Studio is listening on ${host}, not only this machine. Anyone on that network with the ` +
      `token can edit this app and run its commands.`,
  };
}

/**
 * Studio opens a browser only when asked with --open, and never where nobody is watching: a
 * non-TTY stdout (tests, pipes, Claude Code), CI, or FAST_NO_OPEN set.
 */
export function shouldOpenBrowser(o: {
  open: boolean;
  isTTY: boolean;
  env: Record<string, string | undefined>;
}): boolean {
  if (!o.open || !o.isTTY) return false;
  return o.env.CI === undefined && o.env.FAST_NO_OPEN === undefined;
}
