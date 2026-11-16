// PRD-159 FR3: how a patched worker runs a patch release in place of the installed package.
//
// A Bun runtime plugin, registered by `--preload` before any Fast module loads. Bun's runtime
// onResolve does not see static imports, so the overlay works at load time: every module keeps
// its installed path (one identity, whether the app imported it as `@fast/core` or the CLI as
// `../../core/src/...`), and onLoad serves the patch's source for it. A file only the patch has
// is imported by its absolute path in the patch folder; its own imports of files the installed
// package also has are pointed back at the installed paths, so no module loads twice.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export interface OverlayMapping {
  /** The installed package's real folder, e.g. `<app>/node_modules/@fast/core`. */
  installed: string;
  /** The unpacked patch release of the same package. */
  patch: string;
}

export const OVERLAY_ENV = "FAST_PATCH_OVERLAY";

const LOADERS = { ts: "ts", tsx: "tsx", js: "js", mjs: "js", jsx: "jsx" } as const;
type Extension = keyof typeof LOADERS;
const RESOLVE_SUFFIXES = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.js"];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

function fileIn(root: string, candidate: string): string | null {
  for (const suffix of RESOLVE_SUFFIXES) {
    const path = `${candidate}${suffix}`;
    if (!path.startsWith(`${root}/`)) return null;
    try {
      if (statSync(path).isFile()) return path;
    } catch {
      // Not there with this suffix.
    }
  }
  return null;
}

// The specifier the module should import instead, or null to leave it.
function retarget(
  mapping: OverlayMapping,
  fromPatchDir: string,
  fromInstalled: boolean,
  specifier: string,
): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const inPatch = fileIn(mapping.patch, resolve(fromPatchDir, specifier));
  if (inPatch === null) return null;
  const twin = join(mapping.installed, relative(mapping.patch, inPatch));
  if (existsSync(twin)) {
    // An installed module resolves this relative import to the twin already.
    return fromInstalled ? null : twin;
  }
  return inPatch;
}

function rewriteImports(
  source: string,
  loader: (typeof LOADERS)[Extension],
  mapping: OverlayMapping,
  fromPatchDir: string,
  fromInstalled: boolean,
): string {
  let imports: { path: string }[];
  try {
    imports = new Bun.Transpiler({ loader }).scanImports(source);
  } catch {
    return source;
  }
  let out = source;
  for (const specifier of new Set(imports.map((entry) => entry.path))) {
    const target = retarget(mapping, fromPatchDir, fromInstalled, specifier);
    if (target === null) continue;
    const quoted = new RegExp(
      `((?:\\bfrom|\\bimport|\\bexport\\s*\\*\\s*from)\\s*\\(?\\s*)(["'])${escapeRegExp(specifier)}\\2`,
      "g",
    );
    out = out.replace(
      quoted,
      (_match, lead: string, quote: string) => `${lead}${quote}${target}${quote}`,
    );
  }
  return out;
}

function extensionOf(path: string): Extension | null {
  const extension = path.slice(path.lastIndexOf(".") + 1);
  return extension in LOADERS ? (extension as Extension) : null;
}

/** The runtime plugin that serves each mapping's patch for its installed package. */
export function createOverlayPlugin(mappings: readonly OverlayMapping[]): import("bun").BunPlugin {
  return {
    name: "fast-patch-overlay",
    setup(build) {
      for (const mapping of mappings) {
        const filter = new RegExp(
          `^(?:${escapeRegExp(mapping.installed)}|${escapeRegExp(mapping.patch)})/.*\\.(?:ts|tsx|js|mjs|jsx)$`,
        );
        build.onLoad({ filter }, (args) => {
          const extension = extensionOf(args.path);
          if (extension === null) return undefined;
          const loader = LOADERS[extension];
          const fromInstalled = args.path.startsWith(`${mapping.installed}/`);
          const rel = relative(fromInstalled ? mapping.installed : mapping.patch, args.path);
          const patched = join(mapping.patch, rel);
          // A file the patch dropped keeps its installed source.
          const file = existsSync(patched) ? patched : args.path;
          const source = readFileSync(file, "utf8");
          return {
            contents: rewriteImports(source, loader, mapping, dirname(patched), fromInstalled),
            loader,
          };
        });
      }
    },
  };
}

/** The mappings a worker was started with, from FAST_PATCH_OVERLAY. */
export function overlayFromEnv(value: string | undefined): OverlayMapping[] {
  if (value === undefined || value === "") return [];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error(`${OVERLAY_ENV} must be a JSON array`);
  return parsed.map((entry) => {
    const mapping = entry as Partial<OverlayMapping>;
    if (typeof mapping.installed !== "string" || typeof mapping.patch !== "string") {
      throw new Error(`${OVERLAY_ENV} entries need installed and patch folders`);
    }
    return { installed: mapping.installed, patch: mapping.patch };
  });
}
