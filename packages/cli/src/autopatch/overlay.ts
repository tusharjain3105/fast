// PRD-159 FR3: how a patched worker runs a patch release in place of the installed package.
//
// A Bun runtime plugin, registered by `--preload` before any Fast module loads. Bun's runtime
// onResolve does not see static imports, so the overlay works at load time: every module keeps
// its installed path (one identity, whether the app imported it as `@fast/core` or the CLI as
// `../../core/src/...`), and onLoad serves the patch's source for it. A file only the patch has
// is imported by its absolute path in the patch folder; its own imports of files the installed
// package also has are pointed back at the installed paths, so no module loads twice.
//
// The patch is read into memory once, at preload, and checked against the file hashes the
// supervisor verified; the overlay serves only that copy, so a file changed on disk afterwards
// is never loaded. Every path is a real path, as Bun reports module paths (a pnpm-style link
// to the package folder resolves to its target).

import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

export interface OverlayMapping {
  /** The package name and the patch version it runs. */
  name: string;
  version: string;
  /** The installed package's folder, e.g. `<app>/node_modules/@fast/core`. */
  installed: string;
  /** The unpacked patch release of the same package. */
  patch: string;
  /** Each file's sha512 (base64), relative to `patch`, from the verified tarball. */
  files: Record<string, string>;
}

/** A mapping with its folders resolved and its files in memory. */
interface LoadedMapping {
  name: string;
  version: string;
  installed: string;
  patch: string;
  sources: Map<string, string>;
}

/** What a worker really loaded from each patch: read by /__fast/health and the supervisor. */
export interface ServedPatch {
  name: string;
  version: string;
  patch: string;
  modules: number;
}

export const OVERLAY_ENV = "FAST_PATCH_OVERLAY";
const SERVED = Symbol.for("fast.patch.served");

const LOADERS = { ts: "ts", tsx: "tsx", js: "js", mjs: "js", jsx: "jsx" } as const;
type Extension = keyof typeof LOADERS;
const RESOLVE_SUFFIXES = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.js"];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

function servedRecord(): Map<string, ServedPatch> {
  const holder = globalThis as Record<symbol, Map<string, ServedPatch> | undefined>;
  holder[SERVED] ??= new Map();
  return holder[SERVED];
}

/** The patches this process has served modules from, by package name. */
export function servedPatches(): ServedPatch[] {
  return [...servedRecord().values()].filter((entry) => entry.modules > 0);
}

/**
 * Resolves a mapping's folders and reads the patch into memory, checking every file against
 * its hash. Throws naming the first file that is missing or differs.
 */
export function loadMapping(mapping: OverlayMapping): LoadedMapping {
  const installed = realpathSync(mapping.installed);
  const patch = realpathSync(mapping.patch);
  const sources = new Map<string, string>();
  for (const [path, hash] of Object.entries(mapping.files)) {
    const bytes = readFileSync(join(patch, path));
    if (!Object.is(createHash("sha512").update(bytes).digest("base64"), hash)) {
      throw new Error(`${mapping.name}@${mapping.version}: ${path} is not the verified file`);
    }
    sources.set(path, new TextDecoder().decode(bytes));
  }
  return { name: mapping.name, version: mapping.version, installed, patch, sources };
}

function fileIn(mapping: LoadedMapping, candidate: string): string | null {
  const rel = relative(mapping.patch, candidate);
  if (rel.startsWith("..")) return null;
  for (const suffix of RESOLVE_SUFFIXES) {
    if (mapping.sources.has(`${rel}${suffix}`)) return join(mapping.patch, `${rel}${suffix}`);
  }
  return null;
}

// The specifier the module should import instead, or null to leave it.
function retarget(
  mapping: LoadedMapping,
  fromPatchDir: string,
  fromInstalled: boolean,
  specifier: string,
): string | null {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return null;
  const inPatch = fileIn(mapping, resolve(fromPatchDir, specifier));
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
  mapping: LoadedMapping,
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
  const loaded = mappings.map(loadMapping);
  return {
    name: "fast-patch-overlay",
    setup(build) {
      for (const mapping of loaded) {
        const served = servedRecord();
        const record: ServedPatch = {
          name: mapping.name,
          version: mapping.version,
          patch: mapping.patch,
          modules: 0,
        };
        served.set(mapping.name, record);
        const filter = new RegExp(
          `^(?:${escapeRegExp(mapping.installed)}|${escapeRegExp(mapping.patch)})/.*\\.(?:ts|tsx|js|mjs|jsx)$`,
        );
        build.onLoad({ filter }, (args) => {
          const extension = extensionOf(args.path);
          if (extension === null) return undefined;
          const loader = LOADERS[extension];
          const fromInstalled = args.path.startsWith(`${mapping.installed}/`);
          const rel = relative(fromInstalled ? mapping.installed : mapping.patch, args.path);
          const patched = mapping.sources.get(rel);
          if (patched === undefined && !fromInstalled) {
            throw new Error(`${args.path} is not part of the verified patch`);
          }
          // A file the patch dropped keeps its installed source.
          const source = patched ?? readFileSync(args.path, "utf8");
          if (patched !== undefined) record.modules += 1;
          return {
            contents: rewriteImports(
              source,
              loader,
              mapping,
              dirname(join(mapping.patch, rel)),
              fromInstalled,
            ),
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
    if (
      typeof mapping.name !== "string" ||
      typeof mapping.version !== "string" ||
      typeof mapping.installed !== "string" ||
      typeof mapping.patch !== "string" ||
      typeof mapping.files !== "object" ||
      mapping.files === null
    ) {
      throw new Error(`${OVERLAY_ENV} entries need name, version, installed, patch and files`);
    }
    return mapping as OverlayMapping;
  });
}
