// What each build replaces `process.env.NODE_ENV` with.
//
// Fast's dev-only code reads `process.env.NODE_ENV`, and Bun's bundler inlines
// that read by default, with the NODE_ENV of the process running the build.

export type ClientMode = "development" | "production";

/**
 * Client builds: a browser has no `process`, so the read becomes a constant
 * ("development" for `fast dev`, "production" for `fast build`), and a
 * production bundle drops the dev branches.
 */
export function clientDefine(mode: ClientMode): Record<string, string> {
  return { "process.env.NODE_ENV": JSON.stringify(mode) };
}

/**
 * Server bundles: the read stays a read, so the server decides at run time
 * (`fast start` sets production) rather than taking the build machine's value.
 */
export function serverDefine(): Record<string, string> {
  return { "process.env.NODE_ENV": "process.env.NODE_ENV" };
}

/** The same, as `bun build` flags, for the `--compile` step. */
export function serverDefineFlags(): string[] {
  return Object.entries(serverDefine()).map(([key, value]) => `--define=${key}=${value}`);
}
