import { resolve } from "node:path";

// Hash offsets are multiples of 4 in 0..196. The e2e base ports (3100, 3101,
// 3396, 3398) are either different mod 4 or at least 296 apart, so no two bases
// can land on the same port for any checkout. A new base must keep that: differ
// mod 4 from the others, or sit more than 196 away.
const OFFSET_STEP = 4;
const OFFSET_SLOTS = 50;
const MAX_PORT = 65535;

// __dirname, not import.meta.dir: Playwright loads configs as CommonJS under node.
const REPO_ROOT = resolve(__dirname, "..", "..");

// FNV-1a: tiny, deterministic across runtimes, no crypto import needed.
function hashPath(path: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    hash ^= path.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function parseOffsetOverride(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`FAST_E2E_PORT_OFFSET must be a non-negative integer, got "${raw}"`);
  }
  return Number(raw);
}

/**
 * Port for an e2e server: `base` plus a stable per-checkout offset, so checkouts
 * on one machine do not share a server. `FAST_E2E_PORT_OFFSET` overrides the
 * offset; `0` gives the base port back.
 */
export function e2ePort(base: number, checkoutPath: string = REPO_ROOT): number {
  const raw = process.env.FAST_E2E_PORT_OFFSET;
  const offset =
    raw === undefined || raw === ""
      ? (hashPath(checkoutPath) % OFFSET_SLOTS) * OFFSET_STEP
      : parseOffsetOverride(raw);
  const port = base + offset;
  if (port > MAX_PORT) {
    throw new Error(
      `FAST_E2E_PORT_OFFSET=${offset} puts base port ${base} at ${port}, above ${MAX_PORT}`,
    );
  }
  return port;
}

/** Reuse an already-running server only when `FAST_E2E_REUSE=1`. */
export function e2eReuse(): boolean {
  return process.env.FAST_E2E_REUSE === "1";
}
