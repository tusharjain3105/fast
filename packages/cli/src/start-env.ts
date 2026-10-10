/**
 * `fast start` serves a built app, so it is production unless told otherwise.
 * Without this, a deploy that runs `bun run start` gets dev behaviour: insecure
 * cookies and the dev session secret fallback.
 */
export function defaultStartEnv(env: Record<string, string | undefined>): void {
  env.NODE_ENV ??= "production";
}
