// PRD-154 step 4 review: runs one command (Studio's `fast dev` child, or a preview's) inside
// Anthropic's sandbox-runtime with outbound network open. The `srt` CLI has no way to allow
// every host, so this process holds the sandbox's proxies and answers its ask callback with
// yes, while the settings file still denies reads of keys and Studio's state and keeps writes
// in the app. It lives for as long as the command does and passes on SIGTERM and SIGINT.
//
//   bun sandbox-launcher.ts <settings.json> -- <argv...>

import { readFileSync } from "node:fs";

import { SandboxManager, type SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime";

/** One argument quoted for /bin/sh. */
export function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(arg)) return arg;
  return `'${arg.replaceAll("'", `'"'"'`)}'`;
}

async function main(): Promise<void> {
  const [settingsFile, separator, ...argv] = process.argv.slice(2);
  if (settingsFile === undefined || separator !== "--" || argv.length === 0) {
    console.error("usage: sandbox-launcher <settings.json> -- <command...>");
    process.exit(2);
  }
  const config = JSON.parse(readFileSync(settingsFile, "utf8")) as SandboxRuntimeConfig;
  // Every host the allow and deny lists leave open is allowed: the app calls APIs.
  await SandboxManager.initialize(config, async () => true);
  const command = await SandboxManager.wrapWithSandbox(argv.map(shellQuote).join(" "));
  const child = Bun.spawn(["/bin/sh", "-c", command], {
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  });
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => child.kill(signal));
  }
  const code = await child.exited;
  SandboxManager.cleanupAfterCommand();
  await SandboxManager.reset().catch(() => undefined);
  process.exit(code);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(`sandbox: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
