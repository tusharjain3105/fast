// Test-only Ed25519 keys and a signer, made fresh per run; never a production key.
import type { AdvisoryFeed, AdvisoryKeySet, SignedFeed } from "../../src/advisories/feed";

export interface TestKey {
  keyId: string;
  publicKey: string;
  privateKey: CryptoKey;
}

function base64(bytes: ArrayBuffer): string {
  return Buffer.from(new Uint8Array(bytes)).toString("base64");
}

export async function makeKey(keyId: string): Promise<TestKey> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  return {
    keyId,
    publicKey: base64(await crypto.subtle.exportKey("raw", pair.publicKey)),
    privateKey: pair.privateKey,
  };
}

export function keySetOf(keys: TestKey[], threshold = 1, revoked: string[] = []): AdvisoryKeySet {
  return {
    keys: Object.fromEntries(keys.map((key) => [key.keyId, key.publicKey])),
    threshold,
    revoked,
  };
}

const DAY = 24 * 60 * 60 * 1000;

export function feedOf(overrides: Partial<AdvisoryFeed> = {}, now = Date.now()): AdvisoryFeed {
  return {
    schema: 1,
    sequence: 1,
    issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 7 * DAY).toISOString(),
    revokedKeys: [],
    advisories: [
      {
        id: "FAST-2026-0001",
        severity: "critical",
        package: "@fast/core",
        affected: ">=0.2.0 <0.2.4",
        fixed: "0.2.4",
        summary: "Test advisory",
        shields: [{ action: "reject", status: 400, match: { method: ["POST"], path: "/api/**" } }],
        patch: { name: "@fast/core", version: "0.2.4", sha512: `sha512-${"A".repeat(86)}==` },
      },
    ],
    ...overrides,
  };
}

export async function signPayload(payload: string, keys: TestKey[]): Promise<SignedFeed> {
  const bytes = new TextEncoder().encode(payload);
  const signatures = await Promise.all(
    keys.map(async (key) => ({
      keyId: key.keyId,
      signature: base64(await crypto.subtle.sign("Ed25519", key.privateKey, bytes)),
    })),
  );
  return { payload, signatures };
}

export async function signFeed(feed: AdvisoryFeed, keys: TestKey[]): Promise<SignedFeed> {
  return await signPayload(JSON.stringify(feed), keys);
}
