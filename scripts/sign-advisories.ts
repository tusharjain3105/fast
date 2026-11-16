// PRD-159: signs the advisory feed on the maintainer's machine. Keys never leave the key file:
// nothing here prints, logs or commits a private key.
//
//   bun scripts/sign-advisories.ts keygen <key-file>
//     Writes a new Ed25519 key (JWK, mode 0600) and prints its key id and public key, the
//     two values pinned in @fast/core. Refuses to write inside a git work tree.
//
//   bun scripts/sign-advisories.ts sign <feed.json> --key <key-file> [--out <signed.json>]
//     <feed.json> is the feed payload, or an already signed feed to add a signature to (for a
//     threshold above 1). Checks the payload against the feed schema, then writes the signed
//     feed to --out, or stdout.

import {
  chmodSync,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import {
  checkFeedSchema,
  type FeedSignature,
  parseSignedFeed,
  type SignedFeed,
} from "../packages/core/src/advisories/feed";

interface KeyFile {
  keyId: string;
  jwk: JsonWebKey;
}

function base64(bytes: ArrayBuffer | Uint8Array): string {
  return Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString(
    "base64",
  );
}

/** The key id pinned beside a public key: the first 16 hex digits of its SHA-256. */
export async function keyIdFor(rawPublicKey: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", rawPublicKey));
  return Buffer.from(digest).toString("hex").slice(0, 16);
}

// Resolved through symlinks first: a link into a repository is that repository.
function insideGitWorkTree(dir: string): boolean {
  let current = realpathSync(resolve(dir));
  for (;;) {
    if (existsSync(join(current, ".git"))) return true;
    const parent = dirname(current);
    if (Object.is(parent, current)) return false;
    current = parent;
  }
}

function fail(message: string): never {
  console.error(`sign-advisories: ${message}`);
  process.exit(1);
}

async function keygen(keyPath: string): Promise<void> {
  const target = resolve(keyPath);
  if (existsSync(target)) fail(`${target} exists; not overwriting a key`);
  if (!existsSync(dirname(target))) fail(`${dirname(target)} does not exist`);
  if (insideGitWorkTree(dirname(target))) {
    fail(`${target} is inside a git work tree; keep keys out of any repository`);
  }
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const keyId = await keyIdFor(raw);
  const file: KeyFile = { keyId, jwk: await crypto.subtle.exportKey("jwk", pair.privateKey) };
  writeFileSync(target, `${JSON.stringify(file)}\n`, { mode: 0o600, flag: "wx" });
  chmodSync(target, 0o600);
  console.log(`keyId: ${keyId}`);
  console.log(`publicKey: ${base64(raw)}`);
}

function readKeyFile(keyPath: string): KeyFile {
  const target = resolve(keyPath);
  if (!existsSync(target)) fail(`no key file at ${target}`);
  if ((statSync(target).mode & 0o077) !== 0) {
    console.error(`sign-advisories: warning: ${target} is readable by others; chmod 600 it`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(target, "utf8"));
  } catch {
    fail(`${target} is not a key file`);
  }
  const file = parsed as Partial<KeyFile>;
  if (typeof file.keyId !== "string" || typeof file.jwk !== "object" || file.jwk === null) {
    fail(`${target} is not a key file`);
  }
  return file as KeyFile;
}

/** Refuses a key kept in a repository, or whose keyId is not its own public key's. */
async function checkKeyFile(keyPath: string, key: KeyFile): Promise<void> {
  if (insideGitWorkTree(dirname(realpathSync(resolve(keyPath))))) {
    fail(`${resolve(keyPath)} is inside a git work tree; keep keys out of any repository`);
  }
  const x = key.jwk.x;
  if (typeof x !== "string") fail("the key file has no public key");
  const raw = Uint8Array.from(Buffer.from(x, "base64url"));
  if (raw.length !== 32 || (await keyIdFor(raw)) !== key.keyId) {
    fail(`the key file's keyId ${key.keyId} does not match its public key`);
  }
}

/** Signs `payload` (a feed as a JSON string) with the key file's key. */
export async function signPayload(payload: string, key: KeyFile): Promise<FeedSignature> {
  const privateKey = await crypto.subtle.importKey("jwk", key.jwk, { name: "Ed25519" }, false, [
    "sign",
  ]);
  const signature = await crypto.subtle.sign(
    "Ed25519",
    privateKey,
    new TextEncoder().encode(payload),
  );
  return { keyId: key.keyId, signature: base64(signature) };
}

async function sign(feedPath: string, keyPath: string, outPath: string | undefined): Promise<void> {
  const text = readFileSync(resolve(feedPath), "utf8");
  const existing = parseSignedFeed(text);
  let envelope: SignedFeed;
  if (existing === null) {
    let feed: unknown;
    try {
      feed = JSON.parse(text);
    } catch {
      fail(`${feedPath} is not JSON`);
    }
    envelope = { payload: `${JSON.stringify(feed, null, 2)}\n`, signatures: [] };
  } else {
    envelope = existing;
  }
  try {
    checkFeedSchema(JSON.parse(envelope.payload));
  } catch (e) {
    fail(`the feed does not fit the schema: ${e instanceof Error ? e.message : String(e)}`);
  }
  const key = readKeyFile(keyPath);
  await checkKeyFile(keyPath, key);
  const signature = await signPayload(envelope.payload, key);
  const signed: SignedFeed = {
    payload: envelope.payload,
    signatures: [...envelope.signatures.filter((s) => s.keyId !== key.keyId), signature],
  };
  const output = `${JSON.stringify(signed, null, 2)}\n`;
  if (outPath === undefined) process.stdout.write(output);
  else writeFileSync(resolve(outPath), output);
}

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const [command, target] = args;
  if (Object.is(command, "keygen") && target !== undefined) {
    await keygen(target);
  } else if (Object.is(command, "sign") && target !== undefined) {
    const keyPath = option(args, "--key");
    if (keyPath === undefined) fail("sign needs --key <key-file>");
    await sign(target, keyPath, option(args, "--out"));
  } else {
    fail(
      "usage: sign-advisories keygen <key-file> | sign <feed.json> --key <key-file> [--out <file>]",
    );
  }
}
