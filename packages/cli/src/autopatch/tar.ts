// PRD-159 FR3: unpacks a patch release's npm tarball itself, with no installer and so no
// lifecycle scripts. Only regular files and folders under `package/` are written; a `..`, an
// absolute path, a link or a device fails the whole archive, which leaves nothing behind.

import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";

import { patchRefused } from "./errors";

const BLOCK = 512;
/** The largest unpacked patch accepted: a framework package, not a download of anything. */
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 10_000;

function text(block: Uint8Array, start: number, length: number): string {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end === -1 ? slice : slice.subarray(0, end));
}

function octal(block: Uint8Array, start: number, length: number): number {
  const value = text(block, start, length).trim();
  if (!/^[0-7]*$/.test(value)) throw patchRefused("tarball: a header field is not octal");
  return value === "" ? 0 : Number.parseInt(value, 8);
}

function checksumOk(block: Uint8Array): boolean {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : (block[i] ?? 0);
  return sum === octal(block, 148, 8);
}

// Pax record lengths count bytes, so the records are walked as bytes, not characters.
function paxPath(body: Uint8Array): string | undefined {
  const decoder = new TextDecoder();
  let at = 0;
  let path: string | undefined;
  while (at < body.length) {
    const space = body.indexOf(32, at);
    if (space === -1) break;
    const length = Number.parseInt(decoder.decode(body.subarray(at, space)), 10);
    if (!Number.isInteger(length) || length <= 0 || at + length > body.length) {
      throw patchRefused("tarball: a bad pax record");
    }
    const record = decoder.decode(body.subarray(space + 1, at + length - 1));
    const equals = record.indexOf("=");
    if (Object.is(record.slice(0, equals), "path")) path = record.slice(equals + 1);
    at += length;
  }
  return path;
}

/** The path inside the package, or throws: under `package/`, no `..`, nothing odd. */
function safeRelative(name: string): string {
  if (name.includes("\0") || name.includes("\\")) throw patchRefused(`tarball: refused ${name}`);
  if (!name.startsWith("package/")) throw patchRefused(`tarball: ${name} is outside package/`);
  const parts = name
    .slice("package/".length)
    .split("/")
    .filter((part) => part !== "");
  if (parts.some((part) => part === ".." || part === ".")) {
    throw patchRefused(`tarball: refused ${name}`);
  }
  return parts.join("/");
}

export interface TarFile {
  /** The path inside the package, `/`-separated. */
  path: string;
  body: Uint8Array;
}

/**
 * Reads a gzipped npm tarball's files, checking every entry: only regular files and folders
 * under `package/`, no `..`, no absolute path, no link or device, no path twice, within the
 * size caps. Throws on the first entry that is not; writes nothing.
 */
export function readPackageTarball(gzipped: Uint8Array): TarFile[] {
  let tar: Uint8Array;
  try {
    // Capped while inflating: a small archive must not unpack into gigabytes in memory.
    tar = new Uint8Array(
      gunzipSync(gzipped, { maxOutputLength: MAX_UNPACKED_BYTES + 1024 * 1024 }),
    );
  } catch (error) {
    throw patchRefused("tarball: not gzip, or inflates past 64 MiB", error);
  }
  const files: TarFile[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let pendingPath: string | undefined;
  let written = 0;
  let entries = 0;
  let sawEnd = false;
  while (offset + BLOCK <= tar.length) {
    const block = tar.subarray(offset, offset + BLOCK);
    if (block.every((byte) => byte === 0)) {
      sawEnd = true;
      break;
    }
    if (!checksumOk(block)) throw patchRefused("tarball: a header checksum is wrong");
    if (++entries > MAX_ENTRIES) throw patchRefused("tarball: too many entries");
    const size = octal(block, 124, 12);
    const type = text(block, 156, 1);
    const prefix = text(block, 345, 155);
    const name =
      pendingPath ?? (prefix === "" ? text(block, 0, 100) : `${prefix}/${text(block, 0, 100)}`);
    const bodyStart = offset + BLOCK;
    const bodyEnd = bodyStart + size;
    if (bodyEnd > tar.length) throw patchRefused("tarball: an entry runs past the end");
    const body = tar.subarray(bodyStart, bodyEnd);
    offset = bodyStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === "x") {
      pendingPath = paxPath(body);
      continue;
    }
    if (type === "g") continue;
    pendingPath = undefined;
    const relative = safeRelative(name);
    if (type === "5") continue;
    if (type !== "0" && type !== "" && type !== "7") {
      throw patchRefused(`tarball: ${name} is not a regular file (type ${type})`);
    }
    if (relative === "") throw patchRefused("tarball: a file named package/");
    if (seen.has(relative)) throw patchRefused(`tarball: ${name} appears twice`);
    seen.add(relative);
    written += size;
    if (written > MAX_UNPACKED_BYTES) throw patchRefused("tarball: unpacks past 64 MiB");
    files.push({ path: relative, body });
  }
  if (!sawEnd || entries === 0) throw patchRefused("tarball: not a complete tar archive");
  return files;
}

/**
 * Unpacks a gzipped npm tarball's `package/` into `dest`, which must not exist yet and is
 * created 0700. The whole archive is checked before anything is written.
 */
export function unpackPackageTarball(gzipped: Uint8Array, dest: string): TarFile[] {
  const files = readPackageTarball(gzipped);
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  // Throws when dest exists: a patch folder is always written fresh.
  mkdirSync(dest, { mode: 0o700 });
  try {
    for (const file of files) {
      const target = join(dest, file.path);
      mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
      writeFileSync(target, new Uint8Array(file.body), { flag: "wx", mode: 0o644 });
    }
  } catch (error) {
    rmSync(dest, { recursive: true, force: true });
    throw error;
  }
  return files;
}

/** Makes an unpacked tree read-only: files 0444, folders 0555. */
export function makeReadOnly(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) makeReadOnly(full);
    else chmodSync(full, 0o444);
  }
  chmodSync(dir, 0o555);
}

/** Removes a tree, read-only folders included. */
export function removeTree(dir: string): void {
  const writable = (folder: string): void => {
    try {
      chmodSync(folder, 0o700);
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (entry.isDirectory()) writable(join(folder, entry.name));
      }
    } catch {
      // Gone already, or not ours: rmSync reports what matters.
    }
  };
  writable(dir);
  rmSync(dir, { recursive: true, force: true });
}
