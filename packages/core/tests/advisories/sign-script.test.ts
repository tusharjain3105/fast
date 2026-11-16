// scripts/sign-advisories.ts: keys stay in their file; the signed feed verifies.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { parseSignedFeed, verifyFeed } from "../../src/advisories/feed";
import { feedOf } from "./test-keys";

const SCRIPT = resolve(import.meta.dir, "..", "..", "..", "..", "scripts", "sign-advisories.ts");
let dir: string;

function run(args: string[]): { code: number; out: string; err: string } {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const proc = Bun.spawnSync(["bun", SCRIPT, ...args], { cwd: dir, env });
  return { code: proc.exitCode, out: proc.stdout.toString(), err: proc.stderr.toString() };
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "fast-sign-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("sign-advisories: keygen and sign", () => {
  let keyId = "";
  let publicKey = "";

  it("keygen writes a 0600 key file and prints only the public half", () => {
    const result = run(["keygen", join(dir, "key.json")]);
    expect(result.code, result.err).toBe(0);
    keyId = /keyId: (\w+)/.exec(result.out)?.[1] ?? "";
    publicKey = /publicKey: (\S+)/.exec(result.out)?.[1] ?? "";
    expect(keyId).toHaveLength(16);
    expect(statSync(join(dir, "key.json")).mode & 0o777).toBe(0o600);
    const { jwk } = JSON.parse(readFileSync(join(dir, "key.json"), "utf8")) as {
      jwk: { d: string };
    };
    expect(result.out).not.toContain(jwk.d);
  });

  it("keygen refuses to overwrite a key or write into a git work tree", () => {
    expect(run(["keygen", join(dir, "key.json")]).code).toBe(1);
    const inRepo = run(["keygen", resolve(import.meta.dir, "never-written.json")]);
    expect(inRepo.code).toBe(1);
    expect(inRepo.err).toContain("git work tree");
  });

  it("sign writes a feed that verifies against the printed key, and no key", async () => {
    writeFileSync(join(dir, "feed.json"), JSON.stringify(feedOf({ sequence: 2 })));
    const result = run(["sign", "feed.json", "--key", "key.json", "--out", "signed.json"]);
    expect(result.code, result.err).toBe(0);
    const text = readFileSync(join(dir, "signed.json"), "utf8");
    const { jwk } = JSON.parse(readFileSync(join(dir, "key.json"), "utf8")) as {
      jwk: { d: string };
    };
    expect(text).not.toContain(jwk.d);
    expect(result.out + result.err).not.toContain(jwk.d);
    const signed = parseSignedFeed(text);
    if (signed === null) throw new Error("not a signed feed");
    const verified = await verifyFeed(signed, {
      highWater: { sequence: 0, revoked: [] },
      keySet: { keys: { [keyId]: publicKey }, threshold: 1 },
      now: Date.now(),
    });
    expect(verified.ok).toBe(true);
  });

  it("sign adds a second key's signature to a signed feed", async () => {
    const second = run(["keygen", join(dir, "key2.json")]);
    const keyId2 = /keyId: (\w+)/.exec(second.out)?.[1] ?? "";
    const publicKey2 = /publicKey: (\S+)/.exec(second.out)?.[1] ?? "";
    const result = run(["sign", "signed.json", "--key", "key2.json", "--out", "signed2.json"]);
    expect(result.code, result.err).toBe(0);
    const signed = parseSignedFeed(readFileSync(join(dir, "signed2.json"), "utf8"));
    if (signed === null) throw new Error("not a signed feed");
    expect(signed.signatures.map((s) => s.keyId)).toEqual([keyId, keyId2]);
    const verified = await verifyFeed(signed, {
      highWater: { sequence: 0, revoked: [] },
      keySet: { keys: { [keyId]: publicKey, [keyId2]: publicKey2 }, threshold: 2 },
      now: Date.now(),
    });
    expect(verified.ok).toBe(true);
  });

  it("keygen resolves symlinks before the git check", () => {
    mkdirSync(join(dir, "repo", ".git"), { recursive: true });
    symlinkSync(join(dir, "repo"), join(dir, "link"));
    const result = run(["keygen", join(dir, "link", "key.json")]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("git work tree");
    expect(existsSync(join(dir, "repo", "key.json"))).toBe(false);
  });

  it("sign refuses a key file inside a git work tree", () => {
    copyFileSync(join(dir, "key.json"), join(dir, "repo", "key.json"));
    const result = run(["sign", "feed.json", "--key", join(dir, "link", "key.json")]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("git work tree");
    rmSync(join(dir, "repo", "key.json"));
  });

  it("sign refuses a key file whose keyId is not its public key's", () => {
    const file = JSON.parse(readFileSync(join(dir, "key.json"), "utf8")) as { keyId: string };
    writeFileSync(
      join(dir, "forged.json"),
      JSON.stringify({ ...file, keyId: "0000000000000000" }),
      {
        mode: 0o600,
      },
    );
    const result = run(["sign", "feed.json", "--key", "forged.json"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("does not match");
  });

  it("sign refuses a feed that does not fit the schema", () => {
    writeFileSync(join(dir, "bad.json"), JSON.stringify({ ...feedOf(), sequence: 0 }));
    const result = run(["sign", "bad.json", "--key", "key.json"]);
    expect(result.code).toBe(1);
    expect(result.err).toContain("sequence");
  });
});
