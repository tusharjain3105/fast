// Points an app's @fast dependencies at the checkout or at a local release.

import type { Release } from "./releases";

export interface Manifest {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
  [key: string]: unknown;
}

export const FAST_BASE_DEPS = ["@fast/core", "@fast/compiler", "@fast/cli"];

function isFastPackage(name: string): boolean {
  return name.startsWith("@fast/");
}

function fastTarget(name: string, release: Release | null): string {
  if (release === null) return "workspace:*";
  const tarball = release.tarballs[name];
  if (tarball === undefined) {
    throw new Error(`Fast release v${release.version} has no ${name} package.`);
  }
  return `file:${tarball}`;
}

export function pinFastDeps(manifest: Manifest, release: Release | null): Manifest {
  const dependencies: Record<string, string> = { ...manifest.dependencies };
  delete dependencies.fast;
  for (const name of FAST_BASE_DEPS) dependencies[name] ??= "workspace:*";
  for (const name of Object.keys(dependencies)) {
    if (isFastPackage(name)) dependencies[name] = fastTarget(name, release);
  }
  // A @fast package left in devDependencies is declared twice, and its "latest"
  // copy sends the install to the registry, where nothing is published.
  const devDependencies = Object.fromEntries(
    Object.entries(manifest.devDependencies ?? {}).filter(([name]) => !isFastPackage(name)),
  );
  const next: Manifest = { ...manifest, dependencies, devDependencies };
  if (release === null) return next;
  // A packed @fast package names its @fast dependencies by version, which an
  // install also sends to the registry. Overrides keep every one local.
  const local = Object.entries(release.tarballs)
    .filter(([name]) => isFastPackage(name))
    .map(([name, tarball]) => [name, `file:${tarball}`]);
  next.overrides = { ...manifest.overrides, ...Object.fromEntries(local) };
  return next;
}
