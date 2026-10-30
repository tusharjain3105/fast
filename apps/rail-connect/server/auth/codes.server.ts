// Sign-in codes are never stored: each is an HMAC of a nonce saved with the flow step.
import { resolveSessionSecret } from "./secret";

export function newCodeNonce(): string {
  return crypto.randomUUID();
}

export function signInCode(nonce: string): string {
  const mac = new Bun.CryptoHasher("sha256", resolveSessionSecret(process.env))
    .update(`sign-in-code:${nonce}`)
    .digest();
  return String(mac.readUInt32BE(0) % 1_000_000).padStart(6, "0");
}

/** Constant-time comparison, so response timing reveals nothing about the code. */
export function codeMatches(nonce: string | undefined, typed: string): boolean {
  if (nonce === undefined) return false;
  const expected = signInCode(nonce);
  let diff = expected.length ^ typed.length;
  for (let index = 0; index < expected.length; index++) {
    diff |= expected.charCodeAt(index) ^ (typed.charCodeAt(index) || 0);
  }
  return diff === 0;
}
