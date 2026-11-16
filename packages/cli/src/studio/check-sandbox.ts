// PRD-154 step 4 review: the commands Studio runs after a build turn (migrations, the dev-user
// seed, check, build, tests) run code Claude wrote, so they run in a sandbox: Anthropic's
// sandbox-runtime (Seatbelt on macOS, bubblewrap on Linux), with no network, writes only inside
// the app (never its git, Claude settings, packages, package files or .env) and a private temp
// folder, and no reads of the person's keys, cloud credentials, Claude's own files or Studio's
// state. Where it cannot run, Studio asks before running the checks without it.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { stateDir, studioHome, writeStateFile } from "./state-dir";

export interface CheckSandbox {
  kind: "srt" | "none";
  /** Why there is no sandbox, when there is none. */
  reason: string | null;
  /** The argv that runs `argv` in the sandbox, and the environment it needs. */
  wrap(
    argv: string[],
    env: Record<string, string>,
  ): { argv: string[]; env: Record<string, string> };
  /** Removes the run's private temp folder. */
  cleanup(): void;
}

/** Paths under the home folder no check may read. */
const SECRET_HOME_PATHS = [
  ".ssh",
  ".aws",
  ".azure",
  ".claude",
  ".claude.json",
  ".config/gcloud",
  ".config/gh",
  ".docker",
  ".gnupg",
  ".kube",
  ".netrc",
  ".npmrc",
  ".pypirc",
  "Library/Keychains",
];
/** Paths in the app no check may write: what runs code outside it, or holds secrets. */
const APP_NO_WRITE = [
  ".git",
  ".claude",
  "node_modules",
  "package.json",
  "bun.lock",
  "bunfig.toml",
  ".npmrc",
  ".gitattributes",
  ".env",
  ".env.local",
  ".env.development",
  ".env.production",
  ".env.test",
];

export interface SandboxSettings {
  network: { allowedDomains: string[]; deniedDomains: string[] };
  filesystem: { denyRead: string[]; allowWrite: string[]; denyWrite: string[] };
}

/** sandbox-runtime's settings for one check run. */
export function checkSandboxSettings(
  root: string,
  temp: string,
  home: string = homedir(),
): SandboxSettings {
  return {
    network: { allowedDomains: [], deniedDomains: [] },
    filesystem: {
      denyRead: [...SECRET_HOME_PATHS.map((path) => join(home, path)), studioHome()],
      allowWrite: [root, temp],
      denyWrite: APP_NO_WRITE.map((path) => join(root, path)),
    },
  };
}

function srtEntry(): string | null {
  try {
    return Bun.resolveSync("@anthropic-ai/sandbox-runtime/dist/cli.js", import.meta.dir);
  } catch {
    return null;
  }
}

let probed: { ok: boolean; reason: string | null } | null = null;

/** Whether sandbox-runtime can sandbox a command here, once per Studio. */
async function probe(
  entry: string,
  settingsFile: string,
): Promise<{ ok: boolean; reason: string | null }> {
  if (probed !== null) return probed;
  const proc = Bun.spawn([process.execPath, entry, "-s", settingsFile, "--", "true"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill("SIGKILL"), 20_000);
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  clearTimeout(timer);
  probed =
    code === 0
      ? { ok: true, reason: null }
      : {
          ok: false,
          reason: `the sandbox did not start: ${err.trim().slice(-300) || `exit ${code}`}`,
        };
  return probed;
}

/** For tests: forget the probe's answer. */
export function _resetSandboxProbe(): void {
  probed = null;
}

/** No sandbox: the checks run as Studio does, on the person's word. */
export function noSandbox(reason: string): CheckSandbox {
  return {
    kind: "none",
    reason,
    wrap: (argv, env) => ({ argv, env }),
    cleanup: () => {},
  };
}

/**
 * The sandbox for one round of checks on `root`, or kind "none" with the reason there is none.
 * FAST_STUDIO_CHECK_SANDBOX=off stands in for a machine without one, for tests.
 */
export async function checkSandbox(root: string): Promise<CheckSandbox> {
  if (process.env.FAST_STUDIO_CHECK_SANDBOX === "off") {
    return noSandbox("FAST_STUDIO_CHECK_SANDBOX is off.");
  }
  const entry = srtEntry();
  if (entry === null) return noSandbox("@anthropic-ai/sandbox-runtime is not installed.");
  const realRoot = realpathSync(root);
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-check-")));
  const dir = stateDir(realRoot);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const settingsFile = join(dir, "check-sandbox.json");
  writeStateFile(settingsFile, JSON.stringify(checkSandboxSettings(realRoot, temp)));
  const found = await probe(entry, settingsFile);
  if (!found.ok) {
    rmSync(temp, { recursive: true, force: true });
    return noSandbox(found.reason ?? "the sandbox did not start");
  }
  return {
    kind: "srt",
    reason: null,
    wrap: (argv, env) => ({
      argv: [process.execPath, entry, "-s", settingsFile, "--", ...argv],
      // The only folder outside the app a check may write: its own temp.
      // CLAUDE_CODE_TMPDIR is where sandbox-runtime points the command's TMPDIR, instead of the
      // /tmp/claude every sandboxed command shares.
      env: {
        ...env,
        CLAUDE_CODE_TMPDIR: temp,
        TMPDIR: temp,
        BUN_INSTALL_CACHE_DIR: join(temp, "bun-cache"),
      },
    }),
    cleanup: () => rmSync(temp, { recursive: true, force: true }),
  };
}

// ---------------------------------------------------------------------------
// The dev server: the app's own `fast dev` (and a preview's), sandboxed with the network open
// ---------------------------------------------------------------------------

export interface DevSandboxSettings {
  network: {
    allowedDomains: string[];
    deniedDomains: string[];
    allowLocalBinding: boolean;
    allowMachLookup: string[];
  };
  filesystem: {
    denyRead: string[];
    allowRead: string[];
    allowWrite: string[];
    denyWrite: string[];
  };
}

/**
 * sandbox-runtime's settings for a dev server on `root`: no reads of keys, Claude's files or
 * Studio's state (but `readable`, a preview's own folder in it), writes only in the app and a
 * temp folder, its loopback port open. Outbound hosts are allowed by sandbox-launcher.ts.
 */
export function devSandboxSettings(
  root: string,
  temp: string,
  o: { readable?: readonly string[]; home?: string } = {},
): DevSandboxSettings {
  const home = o.home ?? homedir();
  return {
    network: {
      allowedDomains: [],
      deniedDomains: [],
      allowLocalBinding: true,
      // macOS file events: without them the dev server never sees a route Claude adds.
      allowMachLookup: ["com.apple.FSEvents"],
    },
    filesystem: {
      denyRead: [...SECRET_HOME_PATHS.map((path) => join(home, path)), studioHome()],
      allowRead: [...(o.readable ?? [])],
      allowWrite: [root, temp],
      denyWrite: APP_NO_WRITE.map((path) => join(root, path)),
    },
  };
}

export interface DevSandbox {
  kind: "srt" | "none";
  /** Why there is none, when there is none. */
  reason: string | null;
  /** The argv that runs `argv` in the sandbox. */
  command(argv: string[]): string[];
  /** Added to the dev server's environment. */
  env: Record<string, string>;
  cleanup(): void;
}

const LAUNCHER = join(import.meta.dir, "sandbox-launcher.ts");
let devProbed: { ok: boolean; reason: string | null } | null = null;

async function probeDev(settingsFile: string): Promise<{ ok: boolean; reason: string | null }> {
  if (devProbed !== null) return devProbed;
  const proc = Bun.spawn([process.execPath, LAUNCHER, settingsFile, "--", "true"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill("SIGKILL"), 20_000);
  const err = await new Response(proc.stderr).text();
  const code = await proc.exited;
  clearTimeout(timer);
  devProbed =
    code === 0
      ? { ok: true, reason: null }
      : {
          ok: false,
          reason: `the sandbox did not start: ${err.trim().slice(-300) || `exit ${code}`}`,
        };
  return devProbed;
}

/** For tests: forget the dev probe's answer. */
export function _resetDevSandboxProbe(): void {
  devProbed = null;
}

/** No sandbox for the dev server, on the person's word. */
export function noDevSandbox(reason: string): DevSandbox {
  return { kind: "none", reason, command: (argv) => argv, env: {}, cleanup: () => {} };
}

/**
 * The sandbox for a dev server on `root`, or kind "none" with why. `name` keeps the app's and a
 * preview's settings apart. FAST_STUDIO_DEV_SANDBOX=off stands in for a machine without one.
 */
export async function devSandbox(
  root: string,
  o: { name: string; stateRoot?: string; readable?: readonly string[] },
): Promise<DevSandbox> {
  if (process.env.FAST_STUDIO_DEV_SANDBOX === "off") {
    return noDevSandbox("FAST_STUDIO_DEV_SANDBOX is off.");
  }
  const realRoot = realpathSync(root);
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-dev-")));
  const dir = stateDir(realpathSync(o.stateRoot ?? root));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const settingsFile = join(dir, `${o.name}-sandbox.json`);
  writeStateFile(
    settingsFile,
    JSON.stringify(devSandboxSettings(realRoot, temp, { readable: o.readable })),
  );
  const found = await probeDev(settingsFile);
  if (!found.ok) {
    rmSync(temp, { recursive: true, force: true });
    return noDevSandbox(found.reason ?? "the sandbox did not start");
  }
  return {
    kind: "srt",
    reason: null,
    command: (argv) => [process.execPath, LAUNCHER, settingsFile, "--", ...argv],
    env: { CLAUDE_CODE_TMPDIR: temp, TMPDIR: temp },
    cleanup: () => rmSync(temp, { recursive: true, force: true }),
  };
}
