// PRD-122: `fast dev` hot-reloads the app but runs the Fast code it loaded at
// start. When that code changes (a pull, an upgrade, a framework edit), the
// server keeps the old copy, so a shipped fix looks broken until a restart.
// Watch the packages it was loaded from and say so.

import { existsSync, type FSWatcher, readdirSync, realpathSync, watch } from "node:fs";
import { join, sep } from "node:path";

import { _INLINE_MARK } from "../../core/src/ssr/inline-sources";
import { shouldIgnore } from "./hmr";

/** A Fast package's code directory, watched for changes. */
export interface FastPackageRoot {
  name: string;
  dir: string;
}

const SIBLING_PACKAGES = ["cli", "core", "compiler"];

/** The terminal and browser notice for a changed Fast file. */
export function fastUpdateNotice(label: string): string {
  return `Fast was updated (${label}); restart \`fast dev\` to use it.`;
}

function codeDirOf(packageDir: string): string | null {
  for (const sub of ["src", "dist"]) {
    const candidate = join(packageDir, sub);
    if (existsSync(candidate)) return realpathSync(candidate);
  }
  return null;
}

/**
 * The CLI's sibling packages (what this process imported) and every @fast/*
 * the app installs, resolved through workspace symlinks and deduplicated, so
 * the monorepo and an install each watch one directory per package.
 */
export function fastPackageRoots(cliPackageDir: string, projectPath: string): FastPackageRoot[] {
  const candidates: { name: string; packageDir: string }[] = SIBLING_PACKAGES.map((name) => ({
    name: `@fast/${name}`,
    packageDir: join(cliPackageDir, "..", name),
  }));
  const scope = join(projectPath, "node_modules", "@fast");
  if (existsSync(scope)) {
    for (const name of readdirSync(scope)) {
      candidates.push({ name: `@fast/${name}`, packageDir: join(scope, name) });
    }
  }
  const seen = new Set<string>();
  const roots: FastPackageRoot[] = [];
  for (const { name, packageDir } of candidates) {
    if (!existsSync(packageDir)) continue;
    const dir = codeDirOf(packageDir);
    if (dir === null || seen.has(dir)) continue;
    seen.add(dir);
    roots.push({ name, dir });
  }
  return roots;
}

// Browser-only sources the dev server compiles per request, so an edit there
// is already live and needs no restart.
function isBrowserOnly(root: FastPackageRoot, filename: string): boolean {
  return root.name === "@fast/cli" && filename.startsWith(`studio${sep}ui${sep}`);
}

/**
 * Watches every root and calls `onChange` once per burst of writes with the
 * first changed file, labelled `@fast/<pkg>/<src|dist>/<path>`.
 */
export function watchFastUpdates(
  roots: FastPackageRoot[],
  onChange: (label: string) => void,
  debounceMs = 150,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let first: string | null = null;
  const watchers: FSWatcher[] = [];
  for (const root of roots) {
    const codeDirName = root.dir.split(sep).pop() ?? "src";
    try {
      watchers.push(
        watch(root.dir, { recursive: true }, (_event, filename) => {
          if (!filename || shouldIgnore(filename) || isBrowserOnly(root, filename)) return;
          first ??= `${root.name}/${codeDirName}/${filename.split(sep).join("/")}`;
          if (timer !== null) clearTimeout(timer);
          timer = setTimeout(() => {
            const label = first;
            first = null;
            timer = null;
            if (label !== null) onChange(label);
          }, debounceMs);
        }),
      );
    } catch {
      // A package directory that cannot be watched only loses the notice.
    }
  }
  return () => {
    if (timer !== null) clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
  };
}

/** A script for every page served after the change, so the browser says it too. */
export function fastUpdateNoticeScript(notice: string | null): string {
  if (notice === null) return "";
  return `<script${_INLINE_MARK}>console.warn(${JSON.stringify(`[fast] ${notice}`).replace(/</g, "\\u003c")})</script>`;
}
