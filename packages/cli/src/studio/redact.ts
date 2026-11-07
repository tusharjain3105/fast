// What read_config may show Claude. Fails closed: a key that names a secret by any of its words
// hides its whole value (objects and arrays included), and a string carrying credentials in a URL
// is hidden whatever key holds it. Only an exact lifetime or count word at the end of a key
// (tokenTtl, keyLength) is let through.

export const REDACTED = "[redacted]";

const SECRET_WORDS = new Set([
  "secret",
  "secrets",
  "password",
  "passwords",
  "passwd",
  "passphrase",
  "pass",
  "pwd",
  "token",
  "tokens",
  "key",
  "keys",
  "apikey",
  "apikeys",
  "salt",
  "credential",
  "credentials",
  "auth",
  "authorization",
  "bearer",
  "jwt",
  "cert",
  "certs",
  "certificate",
  "dsn",
  "private",
  "signature",
  "signing",
  "session",
  "cookie",
]);

// The last word of a key that makes it a measure of a secret rather than the secret.
const MEASURE_WORDS = new Set(["ttl", "age", "length", "count", "expires", "max", "min"]);

// scheme://user:pass@ or scheme://token@ anywhere in the string.
const URL_CREDENTIALS = /[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/i;

/** A key's words, lowercased: camelCase, snake_case, kebab-case and SCREAMING_CASE alike. */
function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "")
    .map((word) => word.toLowerCase());
}

function isSecretKey(key: string): boolean {
  const parts = words(key);
  if (!parts.some((word) => SECRET_WORDS.has(word))) return false;
  const last = parts.at(-1) ?? "";
  return !MEASURE_WORDS.has(last);
}

/** The value with secrets masked, and the dotted path of each value masked. */
export function redactSecrets(value: unknown): { value: unknown; redacted: string[] } {
  const redacted: string[] = [];
  function walk(node: unknown, path: string[]): unknown {
    if (typeof node === "string") {
      if (!URL_CREDENTIALS.test(node)) return node;
      redacted.push(path.join("."));
      return REDACTED;
    }
    if (Array.isArray(node)) return node.map((item, i) => walk(item, [...path, String(i)]));
    if (node === null || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(node)) {
      const masked = isSecretKey(key) && item !== null && item !== undefined;
      if (masked && typeof item !== "boolean") {
        out[key] = REDACTED;
        redacted.push([...path, key].join("."));
        continue;
      }
      out[key] = walk(item, [...path, key]);
    }
    return out;
  }
  return { value: walk(value, []), redacted };
}
