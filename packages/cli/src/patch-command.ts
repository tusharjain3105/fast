// PRD-159 FR5: `fast patch`. Lists the advisories that affect the app's installed @fast/*
// versions, and moves them to the lowest patch release that fixes them (never another minor or
// major), so the next deploy carries the fix that autopatch or a shield covered until then.
//
//   fast patch             list, then update package.json and run bun install
//   fast patch --dry-run   list and say what would change; change nothing
//   fast patch --status    a running server's patch level and shields, else the feed view
//   fast patch --force     update even with uncommitted changes to package.json or bun.lock
//
// Exit codes: 0 nothing to do, or updated; 1 an error (refused, or the install failed);
// 2 a usage error; 3 no verified feed (off, no key pinned, or none fetched or cached);
// 10 advisories pending (listed, a dry run, a server running an affected version, or a fix
// in another minor that `fast patch` will not make).

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { AdvisoryFeed } from "../../core/src/advisories/feed";
import { advisoryKeySet } from "../../core/src/advisories/keys";
import {
  ADVISORY_FEED_ENV,
  createAdvisoryLoader,
  feedSourceFrom,
} from "../../core/src/advisories/loader";
import {
  type Affecting,
  affectingAdvisories,
  planPatch,
  readInstalledFast,
} from "./patch-advisories";

export const PATCH_EXIT = { ok: 0, error: 1, usage: 2, noFeed: 3, pending: 10 } as const;

export interface PatchCommandOptions {
  projectPath: string;
  args: string[];
  env: Record<string, string | undefined>;
  log: (line: string) => void;
  error: (line: string) => void;
  /** Runs `bun install` in the app; injected by tests. */
  install?: (cwd: string) => Promise<{ code: number; output: string }>;
}

const FLAGS = new Set(["--dry-run", "--status", "--force", "--port"]);

async function bunInstall(cwd: string): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn([process.execPath, "install"], { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, output: `${out}${err}` };
}

// git with no GIT_* from a hook or a parent, so it reads the app's own repository.
function gitClean(cwd: string, files: string[]): boolean | null {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const proc = Bun.spawnSync(["git", "status", "--porcelain", "--", ...files], { cwd, env });
  if (proc.exitCode !== 0) return null;
  return proc.stdout.toString().trim() === "";
}

async function loadFeed(
  options: PatchCommandOptions,
): Promise<{ feed: AdvisoryFeed } | { problem: string }> {
  const source = feedSourceFrom(options.env[ADVISORY_FEED_ENV], options.projectPath);
  if (source.kind === "off") return { problem: `${ADVISORY_FEED_ENV}=off: no feed to check.` };
  const keySet = advisoryKeySet();
  if (Object.keys(keySet.keys).length === 0) {
    return {
      problem:
        "No advisory key is pinned in this version of Fast yet, so no feed can be trusted. It is pinned when the feed goes live.",
    };
  }
  const loader = createAdvisoryLoader({
    source,
    keySet,
    cacheFile: join(options.projectPath, ".fast", "cache", "advisories.json"),
    log: () => {},
  });
  loader.start();
  await loader.settled();
  loader.stop();
  const feed = loader.current();
  if (feed === null) {
    return {
      problem: `No verified feed: ${loader.status().lastError ?? "none fetched or cached"}.`,
    };
  }
  if (loader.status().lastError !== null) {
    options.log(
      `Using the last good feed (sequence ${feed.sequence}): ${loader.status().lastError}.`,
    );
  }
  return { feed };
}

function describe(entry: Affecting): string {
  const { advisory, version } = entry;
  const shield = advisory.shields === undefined || advisory.shields.length === 0 ? "no" : "yes";
  const rebuild = advisory.rebuild === true ? "yes" : "no";
  return `  ${advisory.id}  ${advisory.severity}  ${advisory.package} ${version} -> fixed in ${advisory.fixed}  shield: ${shield}  rebuild: ${rebuild}${advisory.summary === undefined ? "" : `\n      ${advisory.summary}`}`;
}

function listAdvisories(options: PatchCommandOptions, affecting: Affecting[]): void {
  options.log(
    `${affecting.length} advisor${affecting.length === 1 ? "y affects" : "ies affect"} the installed @fast/* versions:`,
  );
  for (const entry of affecting) options.log(describe(entry));
}

// A range `fast patch` may rewrite: an exact version, ^x or ~x, a tag or `*`.
function rewritable(range: string): boolean {
  return !/^(workspace:|file:|link:|git|github:|https?:|npm:)/.test(range);
}

function newRange(range: string, target: string): string {
  if (range.startsWith("^")) return `^${target}`;
  if (range.startsWith("~")) return `~${target}`;
  if (/^\d+\.\d+\.\d+$/.test(range)) return target;
  // A tag (`latest`) or `*`: pinned to the fix, which a lockfile would otherwise hold back.
  return `^${target}`;
}

async function status(options: PatchCommandOptions, port: number): Promise<number> {
  let details: Record<string, unknown> | null = null;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/__fast/health`, {
      signal: AbortSignal.timeout(2000),
    });
    const body = (await res.json()) as Record<string, unknown>;
    if (typeof body.running === "object" && body.running !== null) details = body;
  } catch {
    // No server there, or not one under the supervisor.
  }
  if (details === null) {
    options.log(`No supervised server answered on 127.0.0.1:${port}; the feed's view of this app:`);
    return await listOnly(options);
  }
  const running = details.running as Record<string, string>;
  const patchedFrom = details.patchedFrom as Record<string, string> | null;
  options.log(`Running on 127.0.0.1:${port}:`);
  for (const [name, version] of Object.entries(running)) {
    const from = patchedFrom?.[name];
    options.log(
      `  ${name} ${version}${from === undefined ? "" : ` (patched from ${from}; the lockfile lacks it)`}`,
    );
  }
  const feed = details.feed as { sequence?: number | null; stale?: boolean } | null;
  options.log(
    feed === null
      ? "  feed: none"
      : `  feed: sequence ${feed.sequence ?? "none"}${feed.stale === true ? ", stale" : ""}`,
  );
  const shields = (details.shields ?? []) as { shield: string; severity: string; hits: number }[];
  options.log(shields.length === 0 ? "  shields: none" : "  shields:");
  for (const shield of shields) {
    options.log(
      `    ${shield.shield} (${shield.severity}): ${shield.hits} hit${shield.hits === 1 ? "" : "s"}`,
    );
  }
  const loaded = await loadFeed(options);
  if ("problem" in loaded) return patchedFrom === null ? PATCH_EXIT.ok : PATCH_EXIT.pending;
  const pending = affectingAdvisories(loaded.feed, running);
  if (pending.length > 0) listAdvisories(options, pending);
  return pending.length > 0 || patchedFrom !== null ? PATCH_EXIT.pending : PATCH_EXIT.ok;
}

async function listOnly(options: PatchCommandOptions): Promise<number> {
  const loaded = await loadFeed(options);
  if ("problem" in loaded) {
    options.log(loaded.problem);
    return PATCH_EXIT.noFeed;
  }
  const affecting = affectingAdvisories(loaded.feed, readInstalledFast(options.projectPath));
  if (affecting.length === 0) {
    options.log("No advisory affects the installed @fast/* versions.");
    return PATCH_EXIT.ok;
  }
  listAdvisories(options, affecting);
  return PATCH_EXIT.pending;
}

export async function runPatchCommand(options: PatchCommandOptions): Promise<number> {
  const { args } = options;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (!FLAGS.has(arg)) {
      options.error(
        `fast patch: unknown option ${arg}. Use --dry-run, --status, --force or --port <n>.`,
      );
      return PATCH_EXIT.usage;
    }
    if (arg === "--port") i++;
  }
  if (args.includes("--status")) {
    const portIndex = args.indexOf("--port");
    const port = Number(portIndex === -1 ? (options.env.PORT ?? "3000") : args[portIndex + 1]);
    if (!Number.isInteger(port) || port <= 0) {
      options.error("fast patch: --port takes a port number.");
      return PATCH_EXIT.usage;
    }
    return await status(options, port);
  }

  const installed = readInstalledFast(options.projectPath);
  if (Object.keys(installed).length === 0) {
    options.error("fast patch: no @fast/* package is installed here. Run bun install first.");
    return PATCH_EXIT.error;
  }
  const loaded = await loadFeed(options);
  if ("problem" in loaded) {
    options.log(loaded.problem);
    return PATCH_EXIT.noFeed;
  }
  const affecting = affectingAdvisories(loaded.feed, installed);
  if (affecting.length === 0) {
    options.log("No advisory affects the installed @fast/* versions.");
    return PATCH_EXIT.ok;
  }
  listAdvisories(options, affecting);
  const plan = planPatch(affecting, installed);
  for (const { affecting: entry, reason } of plan.blocked) {
    options.log(`Not fixed by fast patch: ${entry.advisory.id}, ${reason}.`);
  }
  if (plan.target === null) return PATCH_EXIT.pending;
  const target = plan.target;

  const manifestFile = join(options.projectPath, "package.json");
  const original = readFileSync(manifestFile, "utf8");
  const manifest = JSON.parse(original) as Record<string, Record<string, string> | undefined>;
  const changes: string[] = [];
  for (const field of ["dependencies", "devDependencies"]) {
    const deps = manifest[field];
    if (deps === undefined) continue;
    for (const [name, range] of Object.entries(deps)) {
      if (!name.startsWith("@fast/")) continue;
      if (!rewritable(range)) {
        options.error(
          `fast patch: ${name} is "${range}" in package.json, which fast patch does not rewrite. Move it to ${target} yourself.`,
        );
        return PATCH_EXIT.error;
      }
      const next = newRange(range, target);
      if (next !== range) changes.push(`  ${name}: "${range}" -> "${next}"`);
      deps[name] = next;
    }
  }

  if (options.args.includes("--dry-run")) {
    options.log(`Would move every @fast/* package to ${target}:`);
    for (const line of changes) options.log(line);
    options.log("Then run bun install. Nothing was changed (--dry-run).");
    return PATCH_EXIT.pending;
  }

  const clean = gitClean(options.projectPath, ["package.json", "bun.lock", "bun.lockb"]);
  if (clean === false && !options.args.includes("--force")) {
    options.error(
      "fast patch: package.json or bun.lock has uncommitted changes. Commit or stash them, or rerun with --force.",
    );
    return PATCH_EXIT.error;
  }
  if (clean === null) options.log("Not a git repository: the lockfile's state is not checked.");

  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  const installed2 = await (options.install ?? bunInstall)(options.projectPath);
  if (installed2.code !== 0) {
    writeFileSync(manifestFile, original);
    options.error(
      `fast patch: bun install failed; package.json is as it was.\n${installed2.output.trim()}`,
    );
    return PATCH_EXIT.error;
  }
  const after = readInstalledFast(options.projectPath);
  const behind = Object.entries(after).filter(([, version]) => version !== target);
  if (behind.length > 0) {
    options.error(
      `fast patch: after bun install, ${behind.map(([name, version]) => `${name} is ${version}`).join(", ")}, not ${target}.`,
    );
    return PATCH_EXIT.error;
  }
  options.log(`Updated to ${target}:`);
  for (const [name, version] of Object.entries(after)) {
    options.log(`  ${name} ${installed[name] ?? "?"} -> ${version}`);
  }
  options.log("Restart the server to apply, and commit package.json and bun.lock.");
  return PATCH_EXIT.ok;
}
