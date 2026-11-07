import { describe, expect, it } from "bun:test";

import { REDACTED, redactSecrets } from "../src/studio/redact";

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
