const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const RUN_ID = /^run_[0-9A-Za-z]{22}$/;
// The largest multiple of 62 below 256: bytes at or above it are dropped so every
// character is equally likely.
const UNBIASED_LIMIT = 248;

/** `run_` plus 22 random base62 characters: about 131 bits, unguessable. */
export function newRunId(): string {
  return `run_${randomBase62(22)}`;
}

export function isRunId(value: unknown): value is string {
  return typeof value === "string" && RUN_ID.test(value);
}

export function randomBase62(length: number): string {
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte >= UNBIASED_LIMIT) continue;
      out += BASE62[byte % 62];
      if (out.length === length) break;
    }
  }
  return out;
}
