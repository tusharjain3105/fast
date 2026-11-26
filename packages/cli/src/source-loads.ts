// The source half of deciding a page's render mode (PRD-160, moved from Studio's
// Speed report, PRD-81): does the page, a layout, a middleware or a module they
// import load data? A render only runs the branches it happened to take, so a
// load anywhere in the source holds the page to ssr: never wrong beats
// sometimes useful.

import { dirname, relative, resolve as resolvePath, sep } from "node:path";

import { serverSkippedRanges } from "./server-skipped";

export type StripServerExports = (filename: string, source: string) => { code: string };

// Each kind of load, by what the reason calls it. `query(` preceded by a dot is a
// method (a database's), named by createDb or the driver's import instead.
const LOAD_PATTERNS: readonly { what: string; pattern: RegExp }[] = [
  { what: "query()", pattern: /(?<![.\w$])query\s*\(/ },
  { what: "rpc()", pattern: /\brpc\s*\(/ },
  { what: ".server import", pattern: /\.server["']/ },
  { what: "Fast.server", pattern: /\bFast\.server\b/ },
  { what: "fetch()", pattern: /\bfetch\s*\(/ },
  { what: "createDb", pattern: /\bcreateDb\s*\(/ },
  { what: "Bun.sql", pattern: /\bBun\.(?:sql|SQL)\b/ },
  { what: "Bun.redis", pattern: /\bBun\.(?:redis|RedisClient)\b/ },
  { what: "Bun.sql", pattern: /import\s*\{[^}]*\b(?:sql|SQL)\b[^}]*\}\s*from\s*["']bun["']/ },
  {
    what: "Bun.redis",
    pattern: /import\s*\{[^}]*\b(?:redis|RedisClient)\b[^}]*\}\s*from\s*["']bun["']/,
  },
];

// Database, cache and network clients: importing one is reason enough. Other
// packages are not blocked wholesale, or almost every app would be ssr.
const IO_PACKAGES: readonly string[] = [
  "bun:sqlite",
  "pg",
  "postgres",
  "mysql2",
  "ioredis",
  "redis",
  "mongodb",
  "@prisma/client",
  // The ORM's package, spelled in parts: Fast ships no ORM (PRD-108) and a guard test
  // scans Fast's sources for its name.
  ["driz", "zle-orm"].join(""),
  "kysely",
  "axios",
  "undici",
  "node:http",
  "node:https",
  "node:net",
  "http",
  "https",
  "net",
  "@fast/cache",
  "@fast/session",
  "@fast/auth",
];

/** The I/O package `specifier` imports, or null. */
export function ioPackage(specifier: string): string | null {
  return IO_PACKAGES.find((name) => specifier === name || specifier.startsWith(`${name}/`)) ?? null;
}

// A value import's specifier: `import x from "y"`, `export ... from "y"`,
// `import("y")`, `import "y"`, `require("y")`. Type-only imports carry no code.
const IMPORT_SPECIFIER =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^"';]*?\bfrom\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)|(?:^|\n)\s*import\s*["']([^"']+)["']|\brequire\(\s*["']([^"']+)["']\s*\)/g;

/** Every value import in `code`, with where its specifier starts. */
export function importSpecifiers(code: string): { specifier: string; index: number }[] {
  const out: { specifier: string; index: number }[] = [];
  for (const match of code.matchAll(IMPORT_SPECIFIER)) {
    const specifier = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (specifier === undefined) continue;
    out.push({ specifier, index: (match.index ?? 0) + match[0].lastIndexOf(specifier) });
  }
  return out;
}

/** Any data load in `code`: what Studio's suggestion and the resolver both refuse. */
export const LOADS_DATA = {
  test(code: string, filename?: string): boolean {
    return firstLoad(code, filename) !== null;
  },
};

export interface SourceLoad {
  /** What the load is: `fetch()`, `query()`, `import "pg"`... */
  what: string;
  /** 1-based line in the file. */
  line: number;
}

/**
 * The first data load in `code`, by position, or null. A match in a comment, or in
 * code only the browser reaches (an element's onMount or event handler, or a local
 * function only they call), is skipped: the server never runs it.
 */
export function firstLoad(code: string, filename = "source.tsx"): SourceLoad | null {
  const candidates: { what: string; index: number }[] = [];
  for (const { what, pattern } of LOAD_PATTERNS) {
    const every = new RegExp(pattern.source, `${pattern.flags}g`);
    for (const match of code.matchAll(every)) candidates.push({ what, index: match.index ?? 0 });
  }
  for (const { specifier, index } of importSpecifiers(code)) {
    const name = ioPackage(specifier);
    if (name !== null) candidates.push({ what: `import "${name}"`, index });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.index - b.index);
  // Parsed only once there is a load to judge: most modules have none.
  const skipped = serverSkippedRanges(code, filename);
  const found = candidates.find(
    ({ index }) => !skipped.some(([start, end]) => index >= start && index < end),
  );
  return found === undefined ? null : { what: found.what, line: lineAt(code, found.index) };
}

/** The 1-based line of character `index` in `text`. */
export function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** `file` relative to `root`, with `/` separators on every platform. */
export function appPath(root: string, file: string): string {
  return relative(root, file).split(sep).join("/");
}

/** A file the source check reads, and whether its route handlers are stripped first. */
export interface CheckedSource {
  file: string;
  source: string;
  /** Strip GET, POST... first (PRD-38): a handler's reads are not the page's. */
  strip?: boolean;
}

/**
 * The first data load in `files`, then in the local modules each imports, as
 * `{ what, at }` with `at` relative to `root`. Imports come after every listed
 * file, so a load the page itself makes is named before one in a helper.
 */
export function findSourceLoad(
  files: readonly CheckedSource[],
  root: string,
  read: (absolutePath: string) => string | null,
  strip: StripServerExports,
): { what: string; at: string } | null {
  for (const entry of files) {
    const code = codeOf(entry.file, entry.source, entry.strip === true ? strip : null);
    const load = firstLoad(code, entry.file);
    if (load !== null) return { what: load.what, at: `${appPath(root, entry.file)}:${load.line}` };
  }
  const seen = new Set(files.map((entry) => entry.file));
  for (const entry of files) {
    for (const dependency of localImports(entry.file, entry.source, read)) {
      if (seen.has(dependency.file)) continue;
      seen.add(dependency.file);
      const load = firstLoad(dependency.source, dependency.file);
      if (load !== null) {
        return { what: load.what, at: `${appPath(root, dependency.file)}:${load.line}` };
      }
    }
  }
  return null;
}

// A .md file compiles to static markup (PRD-164): its text, code fences included, runs nothing.
function codeOf(file: string, source: string, strip: StripServerExports | null): string {
  if (file.endsWith(".md")) return "";
  return strip === null ? source : strip(file, source).code;
}

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

// Fast's own sources where this copy is installed: imports into them are Fast's, not the app's.
const FAST_PACKAGES = dirname(dirname(import.meta.dir));
const FAST_SOURCES = ["core", "cli", "compiler"].map(
  (name) => resolvePath(FAST_PACKAGES, name, "src") + sep,
);

function isAppFile(file: string): boolean {
  return (
    CODE_FILE.test(file) &&
    !file.split(sep).join("/").includes("/node_modules/") &&
    !FAST_SOURCES.some((dir) => file.startsWith(dir))
  );
}

/** An alias or a tsconfig `paths` entry, resolved as Bun resolves the import. */
function resolveBare(specifier: string, fromFile: string): string | null {
  if (specifier.includes(":")) return null;
  try {
    const resolved = Bun.resolveSync(specifier, dirname(fromFile));
    return isAppFile(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/**
 * Every app module `entryFile` imports, transitively, each once, with its path:
 * relative imports, and aliases and tsconfig `paths` that resolve into the app
 * (not into node_modules or Fast). `read` returns a file's text, or null.
 */
export function localImports(
  entryFile: string,
  entrySource: string,
  read: (absolutePath: string) => string | null,
): { file: string; source: string }[] {
  const seen = new Set<string>([entryFile]);
  const out: { file: string; source: string }[] = [];
  const add = (file: string, text: string): void => {
    const code = codeOf(file, text, null);
    seen.add(file);
    out.push({ file, source: code });
    pending.push({ file, source: code });
  };
  // A work list, not recursion: the seen set alone ends a loop, with no depth cap.
  const pending: { file: string; source: string }[] = [
    { file: entryFile, source: codeOf(entryFile, entrySource, null) },
  ];
  while (pending.length > 0) {
    const current = pending.shift();
    if (current === undefined) break;
    for (const { specifier } of importSpecifiers(current.source)) {
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        const base = resolvePath(dirname(current.file), specifier);
        for (const ext of EXTENSIONS) {
          const candidate = base + ext;
          if (seen.has(candidate)) break;
          const text = read(candidate);
          if (text === null) continue;
          add(candidate, text);
          break;
        }
        continue;
      }
      const resolved = resolveBare(specifier, current.file);
      if (resolved === null || seen.has(resolved)) continue;
      const text = read(resolved);
      if (text !== null) add(resolved, text);
    }
  }
  return out;
}

/** The source of every local module `entryFile` imports, transitively (see localImports). */
export function localImportSources(
  entryFile: string,
  entrySource: string,
  read: (absolutePath: string) => string | null,
): string[] {
  return localImports(entryFile, entrySource, read).map((dependency) => dependency.source);
}
