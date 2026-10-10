// Starters: complete apps create-fast copies instead of assembling overlays.
// They live in apps/starters/<name> in the repo and are bundled into a packed
// create-fast at release (bundleStarters).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, rename, rm } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";

import { findMonorepoRoot } from "./releases";

export type StarterKind = "tutorial" | "template";

export interface Starter {
  name: string;
  title: string;
  description: string;
  kind: StarterKind;
  nextSteps: string[];
  dir: string;
}

const KINDS: StarterKind[] = ["tutorial", "template"];
const EXCLUDED_DIRS = new Set(["node_modules", "e2e", "e2e-prod", "test-results", "dist", ".fast"]);

/**
 * The checkout's apps/starters when this create-fast runs from the repo, else
 * the copy bundled beside it. FAST_STARTERS_DIR lets tests point at a fixture.
 */
export function startersRoot(
  createFastDir: string,
  env: Record<string, string | undefined> = process.env,
): string {
  if (env.FAST_STARTERS_DIR !== undefined) return env.FAST_STARTERS_DIR;
  const repo = findMonorepoRoot(createFastDir);
  return repo === null ? join(createFastDir, "starters") : join(repo, "apps", "starters");
}

function readStarter(dir: string): Starter {
  const where = `${basename(dir)}/starter.json`;
  const raw = JSON.parse(readFileSync(join(dir, "starter.json"), "utf8")) as Record<
    string,
    unknown
  >;
  for (const field of ["name", "title", "description"]) {
    const value = raw[field];
    if (typeof value !== "string" || value === "") {
      throw new Error(`${where}: "${field}" must be a non-empty string`);
    }
  }
  if (!KINDS.includes(raw.kind as StarterKind)) {
    throw new Error(`${where}: "kind" must be one of ${KINDS.join(", ")}`);
  }
  const steps = raw.nextSteps;
  if (!Array.isArray(steps) || steps.some((step) => typeof step !== "string")) {
    throw new Error(`${where}: "nextSteps" must be an array of strings`);
  }
  if (raw.name !== basename(dir)) {
    throw new Error(`${where}: "name" must match its directory, ${basename(dir)}`);
  }
  return {
    name: raw.name as string,
    title: raw.title as string,
    description: raw.description as string,
    kind: raw.kind as StarterKind,
    nextSteps: steps as string[],
    dir,
  };
}

export function listStarters(root: string): Starter[] {
  if (!existsSync(root)) return [];
  const starters = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "starter.json")))
    .map((entry) => readStarter(join(root, entry.name)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const tutorials = starters.filter((starter) => starter.kind === "tutorial");
  if (tutorials.length > 1) {
    throw new Error(
      `Only one tutorial starter is allowed: ${tutorials.map((s) => s.name).join(", ")}`,
    );
  }
  return starters;
}

function isEnvFile(name: string): boolean {
  return (name === ".env" || name.startsWith(".env.")) && name !== ".env.example";
}

/** Files a developer's checkout holds that no user's project should get. */
export function isExcluded(relativePath: string): boolean {
  const segments = relativePath.split(sep);
  if (segments.some((segment) => EXCLUDED_DIRS.has(segment))) return true;
  const name = segments.at(-1) ?? "";
  return isEnvFile(name) || /^playwright.*\.config\.ts$/.test(name) || /\.db(-\w+)?$/.test(name);
}

export async function copyStarter(source: string, target: string): Promise<void> {
  await cp(source, target, {
    recursive: true,
    filter: (from) => {
      const rel = relative(source, from);
      return rel === "" || (rel !== "starter.json" && !isExcluded(rel));
    },
  });
  // Bundles store it as _gitignore: packers drop or obey a nested .gitignore.
  const bundled = join(target, "_gitignore");
  if (existsSync(bundled)) await rename(bundled, join(target, ".gitignore"));
}

/** Copies every starter into a packed create-fast's starters/ (release time). */
export async function bundleStarters(source: string, target: string): Promise<string[]> {
  await rm(target, { recursive: true, force: true });
  const starters = listStarters(source);
  for (const starter of starters) {
    const dir = join(target, starter.name);
    await copyStarter(starter.dir, dir);
    await cp(join(starter.dir, "starter.json"), join(dir, "starter.json"));
    const ignore = join(dir, ".gitignore");
    if (existsSync(ignore)) await rename(ignore, join(dir, "_gitignore"));
  }
  return starters.map((starter) => starter.name);
}
