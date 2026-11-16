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
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";

import type { AdvisoryPatch } from "../../../core/src/advisories/feed";
import { readPackageTarball, unpackPackageTarball } from "./tar";

export const DEFAULT_REGISTRY = "https://registry.npmjs.org";
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_TARBALL_BYTES = 32 * 1024 * 1024;

export interface PreparedPatch {
  name: string;
  version: string;
  /** The unpacked package, the folder `@fast/<name>` loads from in a patched worker. */
  dir: string;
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
  if (declared > limit) throw new Error(`${what} is larger than ${limit} bytes`);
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
      throw new Error(`${what} is larger than ${limit} bytes`);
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
    throw new Error(`the tarball URL ${url.origin} is not the registry's ${registry.origin}`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url))) {
    throw new Error(`the registry must be https, not ${url.protocol}`);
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

const SAME_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies", "exports"];

/** Throws naming why the unpacked package is not an acceptable patch of the installed one. */
export function checkPatchManifest(
  manifest: Record<string, unknown>,
  patch: AdvisoryPatch,
  installed: InstalledPackage,
): void {
  if (!Object.is(manifest.name, patch.name) || !Object.is(manifest.version, patch.version)) {
    throw new Error(
      `the tarball is ${String(manifest.name)}@${String(manifest.version)}, not ${patch.name}@${patch.version}`,
    );
  }
  for (const field of SAME_FIELDS) {
    if (!sameJson(manifest[field] ?? null, installed.manifest[field] ?? null)) {
      throw new Error(`${patch.name}@${patch.version} changes ${field}; a patch release may not`);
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

  async function get(url: URL, limit: number, what: string): Promise<Uint8Array> {
    const response = await fetchUrl(url.href, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`${what}: HTTP ${response.status}`);
    return await readCapped(response, limit, what);
  }

  function verifyStored(patch: AdvisoryPatch, installed: InstalledPackage): PreparedPatch | null {
    const paths = patchPaths(options.root, patch);
    if (!existsSync(paths.tarball) || !existsSync(paths.dir)) return null;
    try {
      const tarball = readFileSync(paths.tarball);
      if (!Object.is(sri512(tarball), patch.sha512)) throw new Error("tarball sha512");
      const expected = hashesOf(readPackageTarball(tarball));
      if (!sameJson(treeHashes(paths.dir), expected)) throw new Error("unpacked tree");
      const manifest = JSON.parse(readFileSync(join(paths.dir, "package.json"), "utf8"));
      checkPatchManifest(manifest as Record<string, unknown>, patch, installed);
      return { name: patch.name, version: patch.version, dir: paths.dir };
    } catch {
      rmSync(paths.dir, { recursive: true, force: true });
      rmSync(paths.tarball, { force: true });
      rmSync(paths.manifest, { force: true });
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
    const metadata = JSON.parse(
      new TextDecoder().decode(await get(metadataUrl, MAX_METADATA_BYTES, "registry metadata")),
    ) as { versions?: Record<string, { dist?: { tarball?: string; integrity?: string } }> };
    const dist = metadata.versions?.[patch.version]?.dist;
    if (typeof dist?.tarball !== "string" || typeof dist.integrity !== "string") {
      throw new Error(`the registry has no ${patch.name}@${patch.version}`);
    }
    const tarball = await get(checkedUrl(dist.tarball, registry), MAX_TARBALL_BYTES, "tarball");
    const actual = sri512(tarball);
    if (!Object.is(actual, patch.sha512)) {
      throw new Error(`${patch.name}@${patch.version}: the tarball's sha512 is not the feed's`);
    }
    const npm = dist.integrity.split(/\s+/).find((entry) => entry.startsWith("sha512-"));
    if (!Object.is(npm, actual)) {
      throw new Error(`${patch.name}@${patch.version}: npm's integrity does not match the tarball`);
    }

    const paths = patchPaths(options.root, patch);
    mkdirSync(options.root, { recursive: true, mode: 0o700 });
    // A sibling of the final folder, so the last step is one rename on one filesystem.
    const staging = join(options.root, `.staging-${randomUUID()}`);
    try {
      const files = unpackPackageTarball(tarball, join(staging, "package"));
      const manifest = JSON.parse(readFileSync(join(staging, "package", "package.json"), "utf8"));
      checkPatchManifest(manifest as Record<string, unknown>, patch, installed);
      const stored: StoredManifest = {
        name: patch.name,
        version: patch.version,
        sha512: patch.sha512,
        files: hashesOf(files),
      };
      writeFileSync(join(staging, "manifest.json"), JSON.stringify(stored), { mode: 0o600 });
      writeFileSync(join(staging, "package.tgz"), tarball, { mode: 0o600 });
      mkdirSync(paths.folder, { recursive: true, mode: 0o700 });
      for (const leftover of [paths.dir, paths.tarball, paths.manifest]) {
        rmSync(leftover, { recursive: true, force: true });
      }
      renameSync(join(staging, "package.tgz"), paths.tarball);
      renameSync(join(staging, "manifest.json"), paths.manifest);
      renameSync(join(staging, "package"), paths.dir);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    return { name: patch.name, version: patch.version, dir: paths.dir };
  }

  return { download, verifyStored };
}

/** Whether `dir` can be written: false on a read-only filesystem. */
export function writable(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const probe = join(dir, `.probe-${randomUUID()}`);
    writeFileSync(probe, "", { flag: "wx" });
    rmSync(probe);
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
