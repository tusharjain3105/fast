// An app with @fast/core, cli and compiler installed as copies (as an install lays them out),
// and helpers to start it and to make patch releases of its core.
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export const REPO = resolve(import.meta.dir, "..", "..", "..", "..");

export function installCopy(pkg: string, into: string): void {
  const dest = join(into, pkg);
  mkdirSync(dest, { recursive: true });
  cpSync(join(REPO, "packages", pkg, "src"), join(dest, "src"), { recursive: true });
  cpSync(join(REPO, "packages", pkg, "package.json"), join(dest, "package.json"));
  // Third-party dependencies stay where the repo's install put them; @fast/* are siblings.
  const modules = join(REPO, "packages", pkg, "node_modules");
  mkdirSync(join(dest, "node_modules"));
  for (const entry of readdirSync(modules)) {
    if (entry === "@fast") continue;
    symlinkSync(join(modules, entry), join(dest, "node_modules", entry));
  }
}

/** The installed core's files, as a patch release would ship them, with edits applied. */
export function coreFiles(
  version: string,
  edit: (path: string, source: string) => string = (_path, source) => source,
): Record<string, string> {
  return packageFiles("core", version, edit);
}

/** A package's files from the repo, as a patch release would ship them, with edits applied. */
export function packageFiles(
  pkg: string,
  version: string,
  edit: (path: string, source: string) => string = (_path, source) => source,
): Record<string, string> {
  const root = join(REPO, "packages", pkg);
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else {
        const path = relative(root, full);
        files[path] = edit(path, readFileSync(full, "utf8"));
      }
    }
  };
  walk(join(root, "src"));
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
    string,
    unknown
  >;
  files["package.json"] = JSON.stringify({ ...manifest, version }, null, 2);
  return files;
}

export function installedCoreVersion(): string {
  return (
    JSON.parse(readFileSync(join(REPO, "packages", "core", "package.json"), "utf8")) as {
      version: string;
    }
  ).version;
}

export function nextPatch(version: string, by = 1): string {
  const [major, minor, patch] = version.split(".").map(Number);
  return `${major}.${minor}.${(patch ?? 0) + by}`;
}
