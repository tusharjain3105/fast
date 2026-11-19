// PRD-159 FR3: fetches a patch release from the npm registry and keeps it under
// `.fast/patches/<version>/`. The feed's sha512 is the trust anchor; npm's published integrity
// must agree with it. The tarball is unpacked directly (no installer, no scripts), must be the
// package and version the feed names, and must not change dependencies or exports.
//
// Each patch keeps its tarball beside the unpacked tree. At boot the tarball is checked against
// the signed feed again and the tree against the tarball's own file hashes, so a tree changed
// on disk is never run.

import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

import type { AdvisoryPatch } from "../../../core/src/advisories/feed";
import { isPatchRefused, patchRefused, patchTransient } from "./errors";
import { makeReadOnly, readPackageTarball, removeTree, unpackPackageTarball } from "./tar";

export const DEFAULT_REGISTRY = "https://registry.npmjs.org";
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_TARBALL_BYTES = 32 * 1024 * 1024;

export interface PreparedPatch {
  name: string;
  version: string;
  /** The unpacked package, the folder `@fast/<name>` loads from in a patched worker. */
  dir: string;
  /**
   * Each file's sha512 (base64), from the verified tarball. A patched worker reads the tree
   * into memory once, checks it against these, and serves only that copy.
   */
  files: Record<string, string>;
}

export interface PatchStoreOptions {
  /** `.fast/patches`, FAST_PATCH_DIR, or a temp folder on a read-only filesystem. */
  root: string;
  registry?: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

/** What a patch is checked against: the installed copy of the same package. */
export interface InstalledPackage {
  name: string;
  /** Its package.json, parsed. */
  manifest: Record<string, unknown>;
}

interface StoredManifest {
  name: string;
  version: string;
  sha512: string;
  files: Record<string, string>;
}

function shortName(name: string): string {
  return name.replace(/^@fast\//, "");
}

function patchPaths(
  root: string,
  patch: AdvisoryPatch,
): {
  folder: string;
  dir: string;
  tarball: string;
  manifest: string;
} {
  const folder = join(root, patch.version);
  const short = shortName(patch.name);
  return {
    folder,
    dir: join(folder, short),
    tarball: join(folder, `${short}.tgz`),
    manifest: join(folder, `${short}.manifest.json`),
  };
}

export function sri512(bytes: Uint8Array): string {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

function fileHash(bytes: Uint8Array): string {
  return createHash("sha512").update(bytes).digest("base64");
}

async function readCapped(response: Response, limit: number, what: string): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > limit) throw patchRefused(`${what} is larger than ${limit} bytes`);
  if (response.body === null) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw patchRefused(`${what} is larger than ${limit} bytes`);
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function isLoopback(url: URL): boolean {
  return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

// https only, except a registry on this machine (a local mirror, or a test's).
function checkedUrl(raw: string, registry: URL): URL {
  const url = new URL(raw);
  if (!Object.is(url.origin, registry.origin)) {
    throw patchRefused(`the tarball URL ${url.origin} is not the registry's ${registry.origin}`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url))) {
    throw patchRefused(`the registry must be https, not ${url.protocol}`);
  }
  return url;
}

function sameJson(a: unknown, b: unknown): boolean {
  return Object.is(JSON.stringify(sortedKeys(a)), JSON.stringify(sortedKeys(b)));
}

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedKeys((value as Record<string, unknown>)[key])]),
  );
}

// What decides which code loads, and what is installed with it: a patch release changes none.
const SAME_FIELDS = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
  "exports",
  "imports",
  "main",
  "bin",
  "type",
];

/** Throws naming why the unpacked package is not an acceptable patch of the installed one. */
export function checkPatchManifest(
  manifest: Record<string, unknown>,
  patch: AdvisoryPatch,
  installed: InstalledPackage,
): void {
  if (!Object.is(manifest.name, patch.name) || !Object.is(manifest.version, patch.version)) {
    throw patchRefused(
      `the tarball is ${String(manifest.name)}@${String(manifest.version)}, not ${patch.name}@${patch.version}`,
    );
  }
  for (const field of SAME_FIELDS) {
    if (!sameJson(manifest[field] ?? null, installed.manifest[field] ?? null)) {
      throw patchRefused(
        `${patch.name}@${patch.version} changes ${field}; a patch release may not`,
      );
    }
  }
}

function treeHashes(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile())
        files[relative(dir, full).split("\\").join("/")] = fileHash(readFileSync(full));
      else files[relative(dir, full)] = "not a regular file";
    }
  };
  walk(dir);
  return files;
}

function hashesOf(files: { path: string; body: Uint8Array }[]): Record<string, string> {
  return Object.fromEntries(files.map((file) => [file.path, fileHash(file.body)]));
}

function readManifest(dir: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
  } catch (error) {
    throw patchRefused("the tarball has no readable package/package.json", error);
  }
}

export interface PatchStore {
  /** Downloads, checks and stores a patch; resolves to it, or rejects naming why not. */
  download(patch: AdvisoryPatch, installed: InstalledPackage): Promise<PreparedPatch>;
  /**
   * A stored patch checked again: its tarball against the feed's sha512, its unpacked tree
   * against the tarball's files. Null when it is missing or does not match (then removed).
   */
  verifyStored(patch: AdvisoryPatch, installed: InstalledPackage): PreparedPatch | null;
}

export function createPatchStore(options: PatchStoreOptions): PatchStore {
  const registry = new URL(options.registry ?? DEFAULT_REGISTRY);
  const fetchUrl = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 30_000;

  // A staging folder left by a process that died mid-download is never used: remove it.
  try {
    for (const entry of readdirSync(options.root)) {
      if (entry.startsWith(".staging-")) removeTree(join(options.root, entry));
    }
  } catch {
    // No root yet.
  }

  async function get(url: URL, limit: number, what: string): Promise<Uint8Array> {
    let response: Response;
    try {
      response = await fetchUrl(url.href, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw patchTransient(`${what}: ${error instanceof Error ? error.message : error}`, error);
    }
    // The registry answering something else (a 404 while a release propagates, a 5xx) is
    // asked again later.
    if (!response.ok) throw patchTransient(`${what}: HTTP ${response.status}`);
    try {
      return await readCapped(response, limit, what);
    } catch (error) {
      if (isPatchRefused(error)) throw error;
      throw patchTransient(`${what}: ${error instanceof Error ? error.message : error}`, error);
    }
  }

  function remove(paths: ReturnType<typeof patchPaths>): void {
    removeTree(paths.dir);
    rmSync(paths.tarball, { force: true });
    rmSync(paths.manifest, { force: true });
  }

  function verifyStored(patch: AdvisoryPatch, installed: InstalledPackage): PreparedPatch | null {
    const paths = patchPaths(options.root, patch);
    if (!existsSync(paths.tarball) || !existsSync(paths.dir)) return null;
    try {
      const tarball = readFileSync(paths.tarball);
      if (!Object.is(sri512(tarball), patch.sha512)) throw new Error("tarball sha512");
      const expected = hashesOf(readPackageTarball(tarball));
      if (!sameJson(treeHashes(paths.dir), expected)) throw new Error("unpacked tree");
      checkPatchManifest(readManifest(paths.dir), patch, installed);
      return { name: patch.name, version: patch.version, dir: paths.dir, files: expected };
    } catch {
      remove(paths);
      return null;
    }
  }

  async function download(
    patch: AdvisoryPatch,
    installed: InstalledPackage,
  ): Promise<PreparedPatch> {
    const stored = verifyStored(patch, installed);
    if (stored !== null) return stored;

    const metadataUrl = checkedUrl(
      `${registry.href.replace(/\/$/, "")}/${patch.name.replace("/", "%2f")}`,
      registry,
    );
    let metadata: {
      versions?: Record<string, { dist?: { tarball?: string; integrity?: string } }>;
    };
    try {
      metadata = JSON.parse(
        new TextDecoder().decode(await get(metadataUrl, MAX_METADATA_BYTES, "registry metadata")),
      );
    } catch (error) {
      if (error instanceof SyntaxError) throw patchTransient("registry metadata is not JSON");
      throw error;
    }
    const dist = metadata.versions?.[patch.version]?.dist;
    if (typeof dist?.tarball !== "string" || typeof dist.integrity !== "string") {
      throw patchTransient(`the registry has no ${patch.name}@${patch.version} yet`);
    }
    const tarball = await get(checkedUrl(dist.tarball, registry), MAX_TARBALL_BYTES, "tarball");
    const actual = sri512(tarball);
    if (!Object.is(actual, patch.sha512)) {
      throw patchRefused(`${patch.name}@${patch.version}: the tarball's sha512 is not the feed's`);
    }
    const npm = dist.integrity.split(/\s+/).find((entry) => entry.startsWith("sha512-"));
    if (!Object.is(npm, actual)) {
      throw patchRefused(
        `${patch.name}@${patch.version}: npm's integrity does not match the tarball`,
      );
    }

    const paths = patchPaths(options.root, patch);
    mkdirSync(options.root, { recursive: true, mode: 0o700 });
    // A sibling of the final folder, so the last step is one rename on one filesystem.
    const staging = join(options.root, `.staging-${randomUUID()}`);
    let files: Record<string, string>;
    try {
      const unpacked = unpackPackageTarball(tarball, join(staging, "package"));
      checkPatchManifest(readManifest(join(staging, "package")), patch, installed);
      files = hashesOf(unpacked);
      const stored: StoredManifest = {
        name: patch.name,
        version: patch.version,
        sha512: patch.sha512,
        files,
      };
      writeFileSync(join(staging, "manifest.json"), JSON.stringify(stored), { mode: 0o600 });
      writeFileSync(join(staging, "package.tgz"), tarball, { mode: 0o600 });
      mkdirSync(paths.folder, { recursive: true, mode: 0o700 });
      remove(paths);
      renameSync(join(staging, "package.tgz"), paths.tarball);
      renameSync(join(staging, "manifest.json"), paths.manifest);
      try {
        renameSync(join(staging, "package"), paths.dir);
        // After the rename: moving a folder needs write access to it.
        makeReadOnly(paths.dir);
      } catch (error) {
        // Another download of the same version finished first: its tree is as good as ours.
        const winner = verifyStored(patch, installed);
        if (winner !== null) return winner;
        throw error;
      }
    } finally {
      removeTree(staging);
    }
    return { name: patch.name, version: patch.version, dir: paths.dir, files };
  }

  return { download, verifyStored };
}

/**
 * Whether `dir` is a safe place for patches: created if missing, a real folder (not a link),
 * owned by this process's user, with no group or other access (tightened when ours), and
 * writable. False on a read-only filesystem, or a folder someone else could have prepared.
 */
export function securePatchDir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    let info = lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) return false;
    const uid = process.getuid?.();
    if (uid !== undefined && info.uid !== uid) return false;
    if ((info.mode & 0o077) !== 0) {
      chmodSync(dir, 0o700);
      info = lstatSync(dir);
      if ((info.mode & 0o077) !== 0) return false;
    }
    const probe = join(dir, `.probe-${randomUUID()}`);
    writeFileSync(probe, "", { flag: "wx" });
    rmSync(probe);
    return true;
  } catch {
    return false;
  }
}
