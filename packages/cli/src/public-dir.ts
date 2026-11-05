// The app's public/ folder (PRD-106): files served at the site root as they are.
// `fast dev` reads them from disk per request; `fast build` copies them into
// .fast/dist/public, and `fast start` lists that copy once and hands each file
// to Bun's router, small files read into memory. No middleware runs for them
// (PRD-48).

import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  type Stats,
  statSync,
  utimesSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { isStaticPattern } from "./dispatch-plan";

export const DEFAULT_PUBLIC_DIR = "public";
/** Where `fast build` puts the copy, under .fast/dist. */
export const BUILT_PUBLIC_DIR = "public";
// The names are not hashed, so a long max-age would serve a stale file after a deploy.
export const PUBLIC_CACHE_CONTROL = "public, max-age=0, must-revalidate";

export interface PublicFile {
  /** Decoded URL path, e.g. "/img/logo.png". */
  url: string;
  /** Real path on disk, symlinks resolved. */
  path: string;
  size: number;
  mtime: Date;
  etag: string;
  type: string;
}

type PublicRoute = { GET: Response; HEAD: Response };

/** How much of the folder `fast start` reads into memory, in bytes. */
export interface MemoryLimits {
  /** A file larger than this stays a file response. */
  file: number;
  /** Once this much is held, the rest stay file responses. */
  total: number;
}

export const DEFAULT_MEMORY_LIMITS: MemoryLimits = { file: 256 * 1024, total: 32 * 1024 * 1024 };

function byteCount(value: unknown, fallback: number): number {
  if (Object.is(value, undefined)) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(
      `fast.config.ts publicMaxMemoryBytes must be a whole number of bytes, or ` +
        `{ file, total } of them, not ${JSON.stringify(value)}.`,
    );
  }
  return value;
}

/**
 * The `publicMaxMemoryBytes` field of fast.config.ts: a number is the per-file
 * limit, an object sets `file` and `total`; unset is 256 KB per file, 32 MB in all.
 */
export function readMemoryLimits(configured: unknown): MemoryLimits {
  if (Object.is(configured, undefined)) return { ...DEFAULT_MEMORY_LIMITS };
  if (typeof configured === "object" && !Object.is(configured, null)) {
    const limits = configured;
    return {
      file: byteCount((limits as { file?: unknown }).file, DEFAULT_MEMORY_LIMITS.file),
      total: byteCount((limits as { total?: unknown }).total, DEFAULT_MEMORY_LIMITS.total),
    };
  }
  return {
    file: byteCount(configured, DEFAULT_MEMORY_LIMITS.file),
    total: DEFAULT_MEMORY_LIMITS.total,
  };
}

export interface PublicServer {
  /**
   * The file for a GET or HEAD of `pathname`, or null when there is none. In
   * `fast start` only names Bun's router cannot key are answered here.
   */
  answer(req: Request, pathname: string): Response | null;
  /** Bun.serve `routes` entries for every listed file whose key Bun can express. */
  routes(isReserved: (path: string) => boolean): Record<string, PublicRoute>;
  /** Bytes the last routes() call read into memory, toward publicMaxMemoryBytes. */
  heldBytes(): number;
}

/**
 * The public folder for `projectPath`, given the `publicDir` field of its
 * fast.config.ts; null when it is `false`.
 */
export function resolvePublicDir(
  projectPath: string,
  configured: unknown,
  routesDir?: string,
): string | null {
  if (Object.is(configured, false)) return null;
  if (Object.is(configured, undefined)) return resolve(projectPath, DEFAULT_PUBLIC_DIR);
  if (typeof configured !== "string" || Object.is(configured.trim(), "")) {
    throw new Error("fast.config.ts publicDir must be a folder name or false.");
  }
  const dir = resolve(projectPath, configured);
  const name = relative(projectPath, dir);
  if (Object.is(name, "") || name.startsWith("..") || isAbsolute(name)) {
    throw new Error(
      `fast.config.ts publicDir must name a folder inside the app, not "${configured}".`,
    );
  }
  // Serving the routes folder would publish the app's source.
  if (routesDir !== undefined && isWithin(dir, resolve(routesDir), true)) {
    throw new Error(`fast.config.ts publicDir "${configured}" holds the routes folder.`);
  }
  return dir;
}

function isWithin(parent: string, child: string, allowSame: boolean): boolean {
  if (Object.is(parent, child)) return allowSame;
  return child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function statOrNull(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

export function publicEtag(size: number, mtimeMs: number): string {
  return `"${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}"`;
}

// ACME challenges, security.txt, apple-app-site-association and assetlinks.json
// must live here, so it is the one dot folder served, and only at the top.
const WELL_KNOWN = ".well-known";

/** Whether a path's segments name no hidden file or folder, `.well-known` at the top aside. */
function visibleSegments(segments: string[]): boolean {
  return segments.every(
    (segment, index) =>
      !segment.startsWith(".") || (Object.is(index, 0) && Object.is(segment, WELL_KNOWN)),
  );
}

/**
 * Whether `real` may be served from `realRoot`: inside it, and with no hidden
 * segment once symlinks are resolved, so a link to .env inside the folder is
 * refused like .env itself.
 */
function servable(realRoot: string, real: string): boolean {
  if (!isWithin(realRoot, real, false)) return false;
  return visibleSegments(relative(realRoot, real).split(sep));
}

function publicFile(url: string, real: string, stat: Stats): PublicFile {
  return {
    url,
    path: real,
    size: stat.size,
    mtime: stat.mtime,
    etag: publicEtag(stat.size, stat.mtimeMs),
    type: Bun.file(real).type,
  };
}

/** Every file the folder serves, sorted by URL. Empty when the folder is missing. */
export function listPublicFiles(root: string): PublicFile[] {
  const realRoot = realOrNull(root);
  if (realRoot === null) return [];
  const files: PublicFile[] = [];
  const visited = new Set<string>([realRoot]);
  function walk(dir: string, prefix: string): void {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (!visibleSegments([...prefix.split("/").slice(1), name])) continue;
      const real = realOrNull(join(dir, name));
      if (real === null || !servable(realRoot as string, real)) continue;
      const stat = statOrNull(real);
      if (stat === null) continue;
      const url = `${prefix}/${name}`;
      if (stat.isFile()) {
        files.push(publicFile(url, real, stat));
      } else if (stat.isDirectory() && !visited.has(real)) {
        // A link back to a parent would otherwise walk forever.
        visited.add(real);
        walk(real, url);
      }
    }
  }
  walk(realRoot, "");
  return files.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
}

/**
 * Copies what the folder serves into `dest`, links resolved; returns how many
 * files. Modification times are kept, so an unchanged file keeps its ETag
 * from one deploy to the next.
 */
export function copyPublicDir(source: string, dest: string): number {
  const files = listPublicFiles(source);
  for (const file of files) {
    const target = join(dest, ...file.url.split("/"));
    mkdirSync(join(target, ".."), { recursive: true });
    copyFileSync(file.path, target);
    utimesSync(target, file.mtime, file.mtime);
  }
  return files.length;
}

/**
 * The decoded segments of a request path, or null when it must never reach a
 * file: dot segments and hidden names (but a top-level .well-known), encoded
 * slashes, empty segments, bad escapes.
 */
export function publicSegments(pathname: string): string[] | null {
  if (!pathname.startsWith("/")) return null;
  const segments: string[] = [];
  for (const raw of pathname.slice(1).split("/")) {
    if (/%(2f|5c)/i.test(raw)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (Object.is(decoded, "") || decoded.includes("\\") || decoded.includes("\0")) return null;
    segments.push(decoded);
  }
  return visibleSegments(segments) ? segments : null;
}

/** One message per public file that a static route also answers, naming both. */
export function publicConflicts(
  files: PublicFile[],
  publicName: string,
  routes: { path: string; file: string }[],
): string[] {
  const urls = new Set(files.map((file) => file.url));
  const messages = routes
    .filter((route) => isStaticPattern(route.path) && urls.has(route.path))
    .map((route) => `${publicName}${route.path} and ${route.file} both answer ${route.path}`);
  return [...new Set(messages)].sort();
}

// Sub-delimiters a browser leaves raw in a path, which encodeURIComponent escapes.
const RAW_IN_PATH = /%(24|26|2B|2C|3B|3D|40)/g;

/**
 * The Bun.serve routes key for a decoded URL: the path as a browser sends it.
 * Null where a segment holds `:` or `*`, which Bun's router reads as syntax.
 */
export function publicRouteKey(url: string): string | null {
  const segments = url.split("/").slice(1);
  if (segments.some((segment) => segment.includes(":") || segment.includes("*"))) return null;
  const encoded = segments.map((segment) =>
    encodeURIComponent(segment).replace(RAW_IN_PATH, (escape) => decodeURIComponent(escape)),
  );
  return `/${encoded.join("/")}`;
}

function matchesEtag(header: string | null, etag: string): boolean {
  if (header === null) return false;
  return header.split(",").some((tag) => {
    const trimmed = tag.trim();
    return Object.is(trimmed, "*") || Object.is(trimmed.replace(/^W\//, ""), etag);
  });
}

function headersFor(file: PublicFile): Record<string, string> {
  return {
    "Content-Type": file.type,
    "Cache-Control": PUBLIC_CACHE_CONTROL,
    ETag: file.etag,
  };
}

function fileResponse(req: Request, file: PublicFile): Response {
  if (matchesEtag(req.headers.get("if-none-match"), file.etag)) {
    return new Response(null, {
      status: 304,
      headers: { "Cache-Control": PUBLIC_CACHE_CONTROL, ETag: file.etag },
    });
  }
  return new Response(Bun.file(file.path), { headers: headersFor(file) });
}

function isReadMethod(method: string): boolean {
  return Object.is(method, "GET") || Object.is(method, "HEAD");
}

/** Whether `name` is in `dir` spelled exactly so, as on a case-sensitive disk. */
function hasExactName(dir: string, name: string): boolean {
  try {
    return readdirSync(dir).includes(name);
  } catch {
    return false;
  }
}

function fitsInMemory(size: number, held: number, memory: MemoryLimits | undefined): boolean {
  if (memory === undefined) return false;
  // A limit of 0 holds nothing, an empty file included.
  if (Object.is(memory.file, 0) || Object.is(memory.total, 0)) return false;
  return size <= memory.file && held + size <= memory.total;
}

/**
 * Serves `root`. Live (dev) looks each request up on disk, so an added or
 * changed file shows at once; otherwise the folder is listed once, here.
 */
export function createPublicServer(
  root: string,
  options: { live: boolean; memory?: MemoryLimits },
): PublicServer {
  const listed = options.live ? [] : listPublicFiles(root);
  // Every other listed file is a Bun route, which answers before the fetch.
  const unkeyable = new Map(
    listed
      .filter((file) => Object.is(publicRouteKey(file.url), null))
      .map((file) => [file.url, file]),
  );

  function liveFile(segments: string[]): PublicFile | null {
    const realRoot = realOrNull(root);
    if (realRoot === null) return null;
    // Exact case, so a case-insensitive disk in dev serves what `fast start` serves.
    let dir = realRoot;
    for (const segment of segments) {
      if (!hasExactName(dir, segment)) return null;
      dir = join(dir, segment);
    }
    const real = realOrNull(dir);
    if (real === null || !servable(realRoot, real)) return null;
    const stat = statOrNull(real);
    if (stat === null || !stat.isFile()) return null;
    return publicFile(`/${segments.join("/")}`, real, stat);
  }

  function answer(req: Request, pathname: string): Response | null {
    if (!options.live && Object.is(unkeyable.size, 0)) return null;
    if (!isReadMethod(req.method)) return null;
    const segments = publicSegments(pathname);
    if (segments === null) return null;
    const file = options.live ? liveFile(segments) : unkeyable.get(`/${segments.join("/")}`);
    return file === null || file === undefined ? null : fileResponse(req, file);
  }

  let heldByRoutes = 0;

  function routes(isReserved: (path: string) => boolean): Record<string, PublicRoute> {
    const table: Record<string, PublicRoute> = {};
    let held = 0;
    for (const file of listed) {
      const key = publicRouteKey(file.url);
      if (key === null || isReserved(file.url)) continue;
      let body: BodyInit = Bun.file(file.path);
      if (fitsInMemory(file.size, held, options.memory)) {
        try {
          body = readFileSync(file.path);
          held += file.size;
        } catch {
          // Left as a file response, which reports the failure per request.
        }
      }
      // Bun answers If-None-Match against the ETag header itself, and HEAD with no
      // body, for an in-memory response and a file response alike.
      const response = new Response(body, { headers: headersFor(file) });
      table[key] = { GET: response, HEAD: response };
    }
    heldByRoutes = held;
    return table;
  }

  return { answer, routes, heldBytes: () => heldByRoutes };
}

interface PublicSetup {
  projectPath: string;
  /** The `publicDir` field of fast.config.ts. */
  configured: unknown;
  routesDir: string;
  /** Every route path and the file that answers it, absolute or project-relative. */
  routes: () => { path: string; file: string }[];
}

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function refuseConflicts(setup: PublicSetup, dir: string, files: PublicFile[]): void {
  if (Object.is(files.length, 0)) return;
  const routes = setup.routes().map((route) => ({
    path: route.path,
    file: toPosix(relative(setup.projectPath, resolve(setup.projectPath, route.file))),
  }));
  const clashes = publicConflicts(files, toPosix(relative(setup.projectPath, dir)), routes);
  if (Object.is(clashes.length, 0)) return;
  throw new Error(
    `A route and a public file answer the same URL:\n` +
      `${clashes.map((line) => `    ${line}`).join("\n")}\n\n` +
      `  Rename or remove one of each pair.`,
  );
}

/**
 * What `fast dev` serves from the folder, or null when publicDir is false.
 * Throws on an invalid publicDir, or a route at a public file's URL.
 */
export function devPublicServer(setup: PublicSetup): PublicServer | null {
  const dir = resolvePublicDir(setup.projectPath, setup.configured, setup.routesDir);
  if (dir === null) return null;
  refuseConflicts(setup, dir, listPublicFiles(dir));
  return createPublicServer(dir, { live: true });
}

/**
 * What `fast start` serves: the copy `fast build` made, listed once, with files
 * within `publicMaxMemoryBytes` read into memory. Throws on an invalid setting.
 */
export function startPublicServer(outDir: string, maxMemoryBytes: unknown): PublicServer {
  return createPublicServer(join(outDir, BUILT_PUBLIC_DIR), {
    live: false,
    memory: readMemoryLimits(maxMemoryBytes),
  });
}

/**
 * `fast build`'s copy into `outDir`/public. Throws on an invalid publicDir or
 * publicMaxMemoryBytes, or a route at a public file's URL; returns how many
 * files were copied.
 */
export function buildPublicDir(
  setup: PublicSetup,
  outDir: string,
  maxMemoryBytes: unknown,
): number {
  readMemoryLimits(maxMemoryBytes);
  const dir = resolvePublicDir(setup.projectPath, setup.configured, setup.routesDir);
  if (dir === null) return 0;
  refuseConflicts(setup, dir, listPublicFiles(dir));
  return copyPublicDir(dir, join(outDir, BUILT_PUBLIC_DIR));
}
