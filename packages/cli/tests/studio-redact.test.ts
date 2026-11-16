import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  createValueRedactor,
  envFileValues,
  envSecretValues,
  REDACTED,
  redactInPlace,
  redactSecrets,
} from "../src/studio/redact";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function appWith(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "fast-env-redact-"));
  dirs.push(root);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}

function masks(value: unknown): unknown {
  return redactSecrets(value).value;
}

// ---------------------------------------------------------------------------
// Secret keys
// ---------------------------------------------------------------------------

describe("redactSecrets(): secret keys", () => {
  it("masks every key that names a secret, at any depth, and lists where", () => {
    const { value, redacted } = redactSecrets({
      title: "x",
      db: { password: "p", nested: [{ apiKey: "k" }] },
      oauth: { clientSecret: "c" },
    });
    expect(value).toEqual({
      title: "x",
      db: { password: REDACTED, nested: [{ apiKey: REDACTED }] },
      oauth: { clientSecret: REDACTED },
    });
    expect(redacted).toEqual(["db.password", "db.nested.0.apiKey", "oauth.clientSecret"]);
  });

  it("masks the words a secret goes by, alone or in a compound name", () => {
    for (const key of [
      "key",
      "encryptionKey",
      "accessKey",
      "access_key",
      "dsn",
      "sentryDsn",
      "auth",
      "bearer",
      "jwt",
      "jwtSecret",
      "cert",
      "tlsCert",
      "privateKey",
      "passphrase",
      "salt",
      "credentials",
      "token",
      "refreshToken",
      "SIGNING_KEY",
    ]) {
      expect(masks({ [key]: "v" })).toEqual({ [key]: REDACTED });
    }
  });

  it("masks a secret key's whole value: arrays and objects included", () => {
    expect(masks({ apiKeys: ["sk-1", "sk-2"] })).toEqual({ apiKeys: REDACTED });
    expect(masks({ secrets: { a: "x", b: ["y"] } })).toEqual({ secrets: REDACTED });
    expect(masks({ auth: { providers: [{ clientId: "id", clientSecret: "s" }] } })).toEqual({
      auth: REDACTED,
    });
  });

  it("keeps lifetimes and counts named after a secret, by exact word only", () => {
    expect(masks({ tokenTtl: 10, sessionMaxAge: 60, keyLength: 32, tokenCount: 2 })).toEqual({
      tokenTtl: 10,
      sessionMaxAge: 60,
      keyLength: 32,
      tokenCount: 2,
    });
    // "age" is a word, not a suffix: Usage is not a lifetime, and is not a secret either.
    expect(masks({ apiKeyUsage: "metered" })).toEqual({ apiKeyUsage: REDACTED });
    expect(masks({ diskUsage: "1GB" })).toEqual({ diskUsage: "1GB" });
  });

  it("keeps ordinary keys and booleans", () => {
    expect(masks({ title: "x", keyboard: "qwerty", monkey: 1, auth: false })).toEqual({
      title: "x",
      keyboard: "qwerty",
      monkey: 1,
      auth: false,
    });
  });
});

// ---------------------------------------------------------------------------
// Secrets inside values
// ---------------------------------------------------------------------------

describe("redactSecrets(): credentials inside URLs", () => {
  it("masks any string holding scheme://user:pass@ or scheme://token@, under any key", () => {
    const { value, redacted } = redactSecrets({
      database: { url: "postgres://u:pw@h:5432/db" },
      monitoring: ["https://abc123@o1.ingest.sentry.io/42"],
      note: "connect with redis://:hunter2@cache:6379 later",
      origin: "https://example.com",
      mail: "someone@example.com",
    });
    expect(value).toEqual({
      database: { url: REDACTED },
      monitoring: [REDACTED],
      note: REDACTED,
      origin: "https://example.com",
      mail: "someone@example.com",
    });
    expect(redacted).toEqual(["database.url", "monitoring.0", "note"]);
  });
});

// ---------------------------------------------------------------------------
// PRD-154 step 4 review: the app's .env values, out of what Studio shows and keeps
// ---------------------------------------------------------------------------

describe("envFileValues(): what a sandboxed command may have printed", () => {
  it("reads every .env file at the root and below, in each way a value is written", () => {
    const root = appWith({
      ".env": [
        "# a comment",
        "DATABASE_URL=postgres://u:hunter2-long@db/app",
        "export STRIPE_KEY=sk_test_1234567890",
        'QUOTED="a quoted secret"',
        "SINGLE='single quoted secret'",
        "INLINE=inline-value-1234 # trailing comment",
        "SHORT=true",
        "PORT=3000",
        "EMPTY=",
      ].join("\n"),
      ".env.local": "LOCAL_TOKEN=local-token-abcdef\n",
      "apps/api/.env.production": "NESTED_SECRET=nested-secret-xyz\n",
    });
    expect(envFileValues(root).sort()).toEqual(
      [
        "a quoted secret",
        "inline-value-1234",
        "local-token-abcdef",
        "nested-secret-xyz",
        "postgres://u:hunter2-long@db/app",
        "single quoted secret",
        "sk_test_1234567890",
      ].sort(),
    );
  });

  it("skips values under 8 characters, examples, and folders that are not the app's", () => {
    const root = appWith({
      ".env": "SHORT=1234567\n",
      ".env.example": "EXAMPLE_URL=http://localhost:3000\n",
      "node_modules/pkg/.env": "DEP_SECRET=dependency-secret\n",
      ".git/.env": "GIT_SECRET=git-folder-secret\n",
    });
    expect(envFileValues(root)).toEqual([]);
  });

  it("an app with no .env has nothing to redact", () => {
    expect(envFileValues(appWith({ "package.json": "{}" }))).toEqual([]);
  });
});

describe("createValueRedactor(): the values, out of text", () => {
  it("replaces every occurrence, the longer value first", () => {
    const redact = createValueRedactor(["secret-value", "secret-value-longer"]);
    expect(redact("a secret-value-longer and secret-value, secret-value")).toBe(
      `a ${REDACTED} and ${REDACTED}, ${REDACTED}`,
    );
  });

  it("with no values, text is unchanged", () => {
    expect(createValueRedactor([])("anything at all")).toBe("anything at all");
  });
});

describe("redaction review: multi-line values, encodings, secrets by key", () => {
  it("a multi-line double-quoted value is one value, with \\n read as a newline", () => {
    const root = appWith({
      ".env": [
        'PRIVATE_KEY="-----BEGIN KEY-----',
        "line-two-of-the-key",
        '-----END KEY-----"',
        'ESCAPED="first-line\\nsecond-line"',
        "AFTER=after-value-123",
      ].join("\n"),
    });
    const values = envFileValues(root);
    expect(values).toContain("-----BEGIN KEY-----\nline-two-of-the-key\n-----END KEY-----");
    expect(values).toContain("first-line\nsecond-line");
    expect(values).toContain("after-value-123");
  });

  it("hides a value however a command printed it: JSON-escaped, base64, base64url or hex", () => {
    const secret = 'pa"ss\\word/with+chars?';
    const redact = createValueRedactor([secret]);
    const b64 = Buffer.from(secret).toString("base64");
    const b64url = Buffer.from(secret).toString("base64url");
    const hex = Buffer.from(secret).toString("hex");
    for (const shown of [
      secret,
      JSON.stringify(secret).slice(1, -1),
      b64,
      b64url,
      hex,
      hex.toUpperCase(),
    ]) {
      expect(redact(`before ${shown} after`)).toBe(`before ${REDACTED} after`);
    }
  });

  it("envSecretValues: the values that look like secrets, not paths or ports", () => {
    const root = appWith({
      ".env": [
        "DATABASE_URL=db/app-local.db",
        "API_TOKEN=plain-but-named-token",
        "REMOTE_DB=postgres://user:pw-1234@db.example.com/app",
        "RANDOMISH=Zx9q81LmPw02aBc7Ke4T",
        "SITE_NAME=My Great Site",
      ].join("\n"),
    });
    expect(envSecretValues(root).sort()).toEqual(
      [
        "Zx9q81LmPw02aBc7Ke4T",
        "plain-but-named-token",
        "postgres://user:pw-1234@db.example.com/app",
      ].sort(),
    );
  });

  it("redactInPlace: every string of an object, keeping the object's identity", () => {
    const line = { text: "has secret-value-99", ok: true };
    const state = { lines: [line], nested: { output: "x secret-value-99 y" }, n: 1 };
    redactInPlace(state, createValueRedactor(["secret-value-99"]));
    expect(state.lines[0]).toBe(line);
    expect(line.text).toBe(`has ${REDACTED}`);
    expect(state.nested.output).toBe(`x ${REDACTED} y`);
  });
});
