// The source half of deciding a page's render mode (PRD-160, moved from Studio's
// Speed report, PRD-81): does the page, a layout, a middleware or a local module
// they import load data? A render only runs the branches it happened to take, so
// a load anywhere in the source holds the page to ssr: never wrong beats
// sometimes useful.

import { dirname, relative, resolve as resolvePath } from "node:path";

export type StripServerExports = (filename: string, source: string) => { code: string };

// Each kind of load, by what the reason calls it. `query(` preceded by a dot is a
// method (a database's), named by createDb instead.
const LOAD_PATTERNS: readonly { what: string; pattern: RegExp }[] = [
  { what: "query()", pattern: /(?<![.\w$])query\s*\(/ },
  { what: "rpc()", pattern: /\brpc\s*\(/ },
  { what: ".server import", pattern: /\.server["']/ },
  { what: "Fast.server", pattern: /\bFast\.server\b/ },
  { what: "fetch()", pattern: /\bfetch\s*\(/ },
  { what: "createDb", pattern: /\bcreateDb\s*\(/ },
];

/** Any data load in `code`: what Studio's suggestion and the resolver both refuse. */
export const LOADS_DATA = new RegExp(LOAD_PATTERNS.map((p) => p.pattern.source).join("|"));

export interface SourceLoad {
  /** What the load is: `fetch()`, `query()`, `.server import`... */
  what: string;
  /** 1-based line in the file. */
  line: number;
}

/** The first data load in `code`, by position, or null. */
export function firstLoad(code: string): SourceLoad | null {
  let best: { what: string; index: number } | null = null;
  for (const { what, pattern } of LOAD_PATTERNS) {
    const match = pattern.exec(code);
    if (match === null) continue;
    if (best === null || match.index < best.index) best = { what, index: match.index };
  }
  if (best === null) return null;
  return { what: best.what, line: lineAt(code, best.index) };
}

/** The 1-based line of character `index` in `text`. */
export function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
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
  const at = (file: string, line: number): string => `${relative(root, file)}:${line}`;
  for (const entry of files) {
    const code = entry.strip === true ? strip(entry.file, entry.source).code : entry.source;
    const load = firstLoad(code);
    if (load !== null) return { what: load.what, at: at(entry.file, load.line) };
  }
  const seen = new Set(files.map((entry) => entry.file));
  for (const entry of files) {
    for (const dependency of localImports(entry.file, entry.source, read)) {
      if (seen.has(dependency.file)) continue;
      seen.add(dependency.file);
      const load = firstLoad(dependency.source);
      if (load !== null) return { what: load.what, at: at(dependency.file, load.line) };
    }
  }
  return null;
}

// A relative value import (`import x from "./y"`, `export ... from "./y"`,
// `import("./y")`). Type-only imports carry no code and are skipped.
const LOCAL_IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^"';]*?\bfrom\s*["'](\.{1,2}\/[^"']+)["']|\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)|(?:^|\n)\s*import\s*["'](\.{1,2}\/[^"']+)["']/g;

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

/**
 * Every local module `entryFile` imports, transitively, each once, up to
 * `maxDepth` levels, with its path. `read` returns a file's text, or null when
 * there is none.
 */
export function localImports(
  entryFile: string,
  entrySource: string,
  read: (absolutePath: string) => string | null,
  maxDepth = 4,
): { file: string; source: string }[] {
  const seen = new Set<string>([entryFile]);
  const out: { file: string; source: string }[] = [];
  const visit = (file: string, source: string, depth: number): void => {
    if (depth >= maxDepth) return;
    for (const match of source.matchAll(LOCAL_IMPORT)) {
      const specifier = match[1] ?? match[2] ?? match[3];
      if (specifier === undefined) continue;
      const base = resolvePath(dirname(file), specifier);
      for (const ext of EXTENSIONS) {
        const candidate = base + ext;
        if (seen.has(candidate)) break;
        const text = read(candidate);
        if (text === null) continue;
        seen.add(candidate);
        out.push({ file: candidate, source: text });
        visit(candidate, text, depth + 1);
        break;
      }
    }
  };
  visit(entryFile, entrySource, 0);
  return out;
}

/** The source of every local module `entryFile` imports, transitively (see localImports). */
export function localImportSources(
  entryFile: string,
  entrySource: string,
  read: (absolutePath: string) => string | null,
  maxDepth = 4,
): string[] {
  return localImports(entryFile, entrySource, read, maxDepth).map(
    (dependency) => dependency.source,
  );
}
